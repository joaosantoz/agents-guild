import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterWork, type Background, type BackgroundReading, type BackgroundStep, type NewConversation, type OpenWorks, type Work, type WorkCall, type WorkChange } from "../../core/ports/background.ts";
import type { ModelAndEffort } from "../../core/ports/models.ts";
import { blocksOf, type Fields, fieldsOf, parsed, textIn, textOf } from "../lines/fields.ts";
import { endOfLines, linesAfter, pointInSameFile, startOfFile } from "../lines/file.ts";
import { pointIn, textFor, timeIn } from "../lines/page.ts";
import { createPlaces, ending, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { placingOf } from "./places.ts";

const longestName = 200;
const settledMilliseconds = 1000;
const longestModel = 200;
const longestEffort = 20;
const madeUpModel = "<synthetic>";
const useless = [{ content: `"type":"api-request-blob"` }];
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

function callsIn(message: unknown): readonly WorkCall[] {
  return blocksOf(fieldsOf(message).content).flatMap(({ type, fields }) => {
    const id = textOf(fields.id);
    const name = nameIn(fieldsOf(fields.input).description);
    return type === "tool_use" && id && name ? [{ id, name }] : [];
  });
}

function startedBy(result: Fields, startedAtMilliseconds: number | null): Work | null {
  if (result.backgroundTaskId !== undefined) return { key: required(textOf(result.backgroundTaskId)), kind: "command", name: null, startedAtMilliseconds: required(startedAtMilliseconds) };
  if (result.status === "async_launched") return { key: required(textOf(result.agentId)), kind: "subagent", name: nameIn(result.description), startedAtMilliseconds: required(startedAtMilliseconds) };
  if (result.resumedAgentId !== undefined) return { key: required(textOf(result.resumedAgentId)), kind: "subagent", name: null, startedAtMilliseconds: required(startedAtMilliseconds) };
  return null;
}

const stoppedBy = ({ task_id: task, task_type: type, message }: Fields): readonly string[] => (typeof task === "string" && typeof type === "string" && typeof message === "string" ? [task] : []);

// Other notices, such as the output of a command that goes on, come in the same place and have no status.
const told = (keys: readonly string[], status: string | null, stillRuns: readonly string[] = []): readonly WorkChange[] => (status === null || stillRuns.includes(status) ? [] : [{ kind: "told", keys, hasEnded: ends.includes(status) }]);

function toldIn(content: unknown): readonly WorkChange[] {
  const text = textIn(blocksOf(content)).trimStart();
  if (!text.startsWith("<task-notification>")) return [];
  const [head = ""] = text.split("<summary>");
  const keys = [...head.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map(([, key = ""]) => key);
  return told(keys, /<status>([^<]*)<\/status>/.exec(head)?.[1] ?? null);
}

export function worksEndedIn(notice: unknown): readonly string[] | null {
  const [change] = toldIn(notice);
  return change?.kind === "told" && change.hasEnded && change.keys.length ? change.keys : null;
}

function answeredIn(line: Fields): readonly WorkChange[] {
  const calls = blocksOf(fieldsOf(line.message).content).flatMap(({ type, fields }) => (type === "tool_result" ? [textOf(fields.tool_use_id) ?? ""] : []));
  const result = fieldsOf(line.toolUseResult);
  const [work, stopped] = [startedBy(result, timeIn(line)), stoppedBy(result)];
  return calls.length || work || stopped.length ? [{ kind: "answered", calls, work, nameOfCall: result.resumedAgentId === undefined, stopped }] : [];
}

function changesIn(line: Fields): readonly WorkChange[] {
  if (line.isSidechain === true) return [];
  if (line.type === "assistant") {
    const calls = callsIn(line.message);
    return calls.length ? [{ kind: "called", calls }] : [];
  }
  if (line.type === "user") return answeredIn(line);
  if (line.type === "queue-operation" && line.operation === "enqueue") return toldIn(line.content);
  const { type, taskId, status } = fieldsOf(line.attachment);
  return type === "task_status" ? told([textOf(taskId) ?? ""], textOf(status), ["running"]) : [];
}

export function workChangesIn(line: Fields): readonly WorkChange[] {
  try {
    return changesIn(line);
  } catch (error) {
    if (error instanceof UnknownFormat) return [{ kind: "unknown" }];
    throw error;
  }
}

export const afterLine = (found: OpenWorks, line: Fields): OpenWorks | null => workChangesIn(line).reduce<OpenWorks | null>((known, change) => known && afterWork(known, change), found);

function usedIn(line: Fields): ModelAndEffort | null {
  if (line.type !== "assistant" || line.isSidechain === true) return null;
  const [model, effort] = [textOf(fieldsOf(line.message).model), textOf(line.effort)];
  if (!model || model === madeUpModel || model.length > longestModel) return null;
  return { model, effort: effort && effort.length <= longestEffort ? effort : null };
}

function lastUsedIn(texts: readonly string[]): ModelAndEffort | null {
  for (const text of texts.toReversed()) {
    const used = text.includes(`"assistant"`) ? usedIn(parsed(text)) : null;
    if (used) return used;
  }
  return null;
}

const foundIn = (texts: readonly string[], before: OpenWorks): OpenWorks | null =>
  texts.filter((text) => telling.some((content) => text.includes(content))).reduce<OpenWorks | null>((found, text) => found && afterLine(found, parsed(text)), before);

async function readStep(path: string, from: BackgroundReading): Promise<BackgroundStep> {
  const point = from.position === null ? startOfFile : pointIn(from.position);
  const size = (await unlessMissing(stat(path), null))?.size ?? 0;
  if (size === point?.offset) return { kind: "read", reading: from, hasMore: false };
  return inTurn("background", async () => {
    const part = point && (await linesAfter(path, point, useless));
    const end = part && (await pointInSameFile(path, point, part.end));
    const texts = part?.lines.map(({ text }) => text) ?? [];
    const found = part && foundIn(texts, { calls: from.calls, works: from.works });
    if (!part || !end || !found) return { kind: "notKnown" };
    return { kind: "read", reading: end.offset === point.offset ? from : { ...from, ...found, used: lastUsedIn(texts) ?? from.used ?? null, position: textFor(end) }, hasMore: part.hasMore };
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
