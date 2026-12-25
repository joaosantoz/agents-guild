import { afterWork, type OpenWorks, type Work, type WorkCall, type WorkChange } from "../../core/ports/background.ts";
import { blocksOf, type Fields, fieldsOf, textIn, textOf } from "../lines/fields.ts";
import { timeIn } from "../lines/page.ts";

const longestName = 200;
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
