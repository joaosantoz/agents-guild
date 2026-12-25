import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Background, BackgroundReading, BackgroundStep, NewConversation, Work, WorkCall } from "../../core/ports/background.ts";
import { blocksOf, type Fields, fieldsOf, parsed, textIn, textOf } from "../lines/fields.ts";
import { endOfLines, linesAfter, pointInSameFile, startOfFile } from "../lines/file.ts";
import { pointIn, textFor, timeIn } from "../lines/page.ts";
import { createPlaces, ending, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { placingOf } from "./places.ts";

type Found = Pick<BackgroundReading, "calls" | "works">;

const mostCalls = 50;
const longestName = 200;
const settledMilliseconds = 1000;
const useless = [`"type":"api-request-blob"`];
const telling = [`"tool_use"`, `"toolUseResult"`, "<task-notification>", `"task_status"`];
const ends = ["completed", "failed", "killed", "stopped"];

class UnknownFormat extends Error {}

function nameIn(value: unknown): string | null {
  const line = (textOf(value) ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  return [...line].slice(0, longestName).join("") || null;
}

function required<Value>(value: Value | null): Value {
  if (value === null || value === "") throw new UnknownFormat();
  return value;
}

const without = (works: readonly Work[], keys: readonly string[]): readonly Work[] => (works.some(({ key }) => keys.includes(key)) ? works.filter(({ key }) => !keys.includes(key)) : works);
const withWork = (works: readonly Work[], work: Work): readonly Work[] => (works.some(({ key }) => key === work.key) ? works : [...works, work]);

function afterCalls({ calls, works }: Found, message: unknown): Found {
  const made = blocksOf(fieldsOf(message).content).flatMap(({ type, fields }): readonly WorkCall[] => {
    const id = textOf(fields.id);
    const name = nameIn(fieldsOf(fields.input).description);
    return type === "tool_use" && id && name ? [{ id, name }] : [];
  });
  const isNew = ({ id }: WorkCall) => !made.some((call) => call.id === id);
  return made.length ? { calls: [...calls.filter(isNew), ...made].slice(-mostCalls), works } : { calls, works };
}

function startedBy(result: Fields, name: string | null, startedAtMilliseconds: number | null): Work | null {
  if (result.backgroundTaskId !== undefined) return { key: required(textOf(result.backgroundTaskId)), kind: "command", name, startedAtMilliseconds: required(startedAtMilliseconds) };
  if (result.status === "async_launched") return { key: required(textOf(result.agentId)), kind: "subagent", name: nameIn(result.description) ?? name, startedAtMilliseconds: required(startedAtMilliseconds) };
  if (result.resumedAgentId !== undefined) return { key: required(textOf(result.resumedAgentId)), kind: "subagent", name: null, startedAtMilliseconds: required(startedAtMilliseconds) };
  return null;
}

const stoppedBy = ({ task_id: task, task_type: type, message }: Fields): readonly string[] => (typeof task === "string" && typeof type === "string" && typeof message === "string" ? [task] : []);

function afterResult({ calls, works }: Found, line: Fields): Found {
  const answered = blocksOf(fieldsOf(line.message).content).flatMap(({ type, fields }) => (type === "tool_result" ? [textOf(fields.tool_use_id)] : []));
  const call = calls.find(({ id }) => answered.includes(id));
  const result = fieldsOf(line.toolUseResult);
  const work = startedBy(result, call?.name ?? null, timeIn(line));
  const left = without(works, stoppedBy(result));
  return { calls: call ? calls.filter(({ id }) => !answered.includes(id)) : calls, works: work ? withWork(left, work) : left };
}

// Other notices, such as the output of a command that goes on, come in the same place and have no status.
function afterStatus({ calls, works }: Found, keys: readonly string[], status: string | null, stillRuns: readonly string[] = []): Found {
  const isOpen = works.some(({ key }) => keys.includes(key));
  if (!isOpen || status === null || stillRuns.includes(status)) return { calls, works };
  if (!ends.includes(status)) throw new UnknownFormat();
  return { calls, works: without(works, keys) };
}

function afterNotice(found: Found, content: unknown): Found {
  const text = textIn(blocksOf(content)).trimStart();
  if (!text.startsWith("<task-notification>")) return found;
  const [head = ""] = text.split("<summary>");
  const keys = [...head.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map(([, key = ""]) => key);
  return afterStatus(found, keys, /<status>([^<]*)<\/status>/.exec(head)?.[1] ?? null);
}

export function afterLine(found: Found, line: Fields): Found {
  if (line.isSidechain === true) return found;
  if (line.type === "assistant") return afterCalls(found, line.message);
  if (line.type === "user") return afterResult(found, line);
  if (line.type === "queue-operation" && line.operation === "enqueue") return afterNotice(found, line.content);
  const { type, taskId, status } = fieldsOf(line.attachment);
  return type === "task_status" ? afterStatus(found, [textOf(taskId) ?? ""], textOf(status), ["running"]) : found;
}

function foundIn(texts: readonly string[], before: Found): Found | null {
  try {
    return texts.filter((text) => telling.some((content) => text.includes(content))).reduce((found, text) => afterLine(found, parsed(text)), before);
  } catch (error) {
    if (error instanceof UnknownFormat) return null;
    throw error;
  }
}

async function readStep(path: string, from: BackgroundReading): Promise<BackgroundStep> {
  const point = from.position === null ? startOfFile : pointIn(from.position);
  const size = (await unlessMissing(stat(path), null))?.size ?? 0;
  if (size === point?.offset) return { kind: "read", reading: from, hasMore: false };
  return inTurn("background", async () => {
    const part = point && (await linesAfter(path, point, useless));
    const end = part && (await pointInSameFile(path, point, part.end));
    const found = part && foundIn(part.lines.map(({ text }) => text), { calls: from.calls, works: from.works });
    if (!part || !end || !found) return { kind: "notKnown" };
    return { kind: "read", reading: end.offset === point.offset ? from : { ...from, ...found, position: textFor(end) }, hasMore: part.hasMore };
  });
}

export function createClaudeBackground(home: string): Background {
  const { placeOf, fileOf } = createPlaces(placingOf(home));
  const listed = new Map<string, { readonly changedAt: number; readonly files: readonly NewConversation[] }>();

  async function filesIn(place: string): Promise<readonly NewConversation[]> {
    const changedAt = (await unlessMissing(stat(place), null))?.mtimeMs ?? null;
    if (changedAt === null) return [];
    const known = listed.get(place);
    if (known?.changedAt === changedAt) return known.files;
    const names = (await readdir(place)).filter((name) => name.endsWith(ending));
    const found = await Promise.all(names.map(async (name) => ({ name, made: await unlessMissing(stat(join(place, name)), null) })));
    const files = found.flatMap(({ name, made }) => (made ? [{ conversation: basename(name, ending), createdAtMilliseconds: made.birthtimeMs || made.ctimeMs }] : []));
    if (Date.now() - changedAt > settledMilliseconds) listed.set(place, { changedAt, files });
    return files;
  }

  return {
    endOf: async (folder, conversation) => {
      const point = await unlessMissing(endOfLines(await fileOf(folder, conversation)), null);
      return point && textFor(point);
    },
    read: async (folder, from) => readStep(await fileOf(folder, from.conversation), from),
    createdAfter: async (folder, milliseconds) => (await filesIn(await placeOf(folder))).filter(({ createdAtMilliseconds }) => createdAtMilliseconds > milliseconds),
  };
}
