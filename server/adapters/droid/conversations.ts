import { join } from "node:path";
import type { Conversations, Entry } from "../../core/ports/conversations.ts";
import { createConversations } from "../lines/conversations.ts";
import { type Block, blocksOf, type Fields, fieldsOf, textIn, textOf } from "../lines/fields.ts";

const complete = ["completed", "spec_handoff"];
// "permission_rejected" is a Stop, or a refusal in the terminal, while Droid asked for a permission.
const interrupted = ["cancelled", "permission_rejected", "process_exit"];

function endingOf(line: Fields, atMilliseconds: number): Entry {
  const reason = textOf(line.reason);
  const id = `${textOf(line.turnId) ?? ""}/end`;
  if (reason !== null && complete.includes(reason)) return { kind: "ended", id, atMilliseconds, how: "complete", reason: null, isTemporary: false };
  if (reason !== null && interrupted.includes(reason)) return { kind: "ended", id, atMilliseconds, how: "interrupted", reason, isTemporary: false };
  return { kind: "ended", id, atMilliseconds, how: "failed", reason, isTemporary: "unknown" };
}

function partOf({ type, text, fields }: Block, id: string, atMilliseconds: number): readonly Entry[] {
  if (type === "text" && text) return [{ kind: "reply", id, atMilliseconds, text }];
  if (type === "tool_use") return [{ kind: "step", id, atMilliseconds, title: textOf(fieldsOf(fields.input).summary) ?? textOf(fields.name) ?? "" }];
  return [];
}

function entriesOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  if (line.type === "agent_turn_outcome") return [endingOf(line, atMilliseconds)];
  const { role, content, visibility, systemNotice } = fieldsOf(line.message);
  if (line.type !== "message" || visibility === "llm_only" || systemNotice === true) return [];
  const id = textOf(line.id) ?? "";
  const blocks = blocksOf(content);
  if (role === "assistant") return blocks.flatMap((block, index) => partOf(block, `${id}/${index}`, atMilliseconds));
  if (role !== "user" || blocks.some(({ type }) => type === "tool_result")) return [];
  const text = textIn(blocks.filter((block) => !block.text.startsWith("<system-reminder>")));
  return text ? [{ kind: "received", id, atMilliseconds, text }] : [];
}

export function createDroidConversations(home: string): Conversations {
  return createConversations({
    root: join(home, ".factory", "sessions"),
    folderName: (folder) => folder.replaceAll("/", "-"),
    uselessWhenLong: [{ content: `"type":"tool_result"` }],
    isSubagent: ({ callingSessionId }) => Boolean(callingSessionId),
    entriesOf,
  });
}
