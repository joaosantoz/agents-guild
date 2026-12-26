import type { WorkChange } from "../../core/ports/background.ts";
import { type Conversations, type Entry, receiptsIn } from "../../core/ports/conversations.ts";
import { createEarlyPlaceOf } from "./early.ts";
import { answersIn } from "./question.ts";
import { uselessInConversation } from "./long-lines.ts";
import { limitOf } from "./refusals.ts";
import { workChangesIn, worksEndedIn } from "./works.ts";
import { withoutPasteMarks } from "./pasted.ts";
import { type ClaudePlaces, createClaudePlaces } from "./places.ts";
import { doingOf, tools } from "./tools.ts";
import { conversationsIn } from "../lines/conversations.ts";
import { wordsOf } from "../lines/did.ts";
import { blockSteps, callIdOf } from "../lines/step.ts";
import { type Block, blocksOf, type Fields, fieldsOf, textIn, textOf } from "../lines/fields.ts";

const command = /^\s*<(?:command-|local-command-)/;
const complete = ["end_turn", "stop_sequence"];
const goesOn = ["tool_use", "pause_turn"];
const temporaryStatuses = [401, 403, 408, 429];
const temporaryByError = new Map<unknown, boolean>([
  ["max_output_tokens", false],
  ["invalid_request", false],
  ["server_error", true],
]);

function isTemporary({ apiErrorStatus: status, error }: Fields): boolean | "unknown" {
  if (typeof status === "number") return status >= 500 || temporaryStatuses.includes(status);
  return temporaryByError.get(error) ?? "unknown";
}

function wasWrittenToTheAgent({ isMeta, origin }: Fields): boolean {
  return isMeta !== true && (textOf(fieldsOf(origin).kind) ?? "human") === "human";
}

function receivedText(line: Fields): string {
  const attachment = fieldsOf(line.attachment);
  if (attachment.type === "queued_command") return wasWrittenToTheAgent(attachment) ? withoutPasteMarks(textIn(blocksOf(attachment.prompt))) : "";
  if (line.type !== "user" || line.isCompactSummary === true || !wasWrittenToTheAgent(line)) return "";
  const blocks = blocksOf(fieldsOf(line.message).content);
  return blocks.some(({ type }) => type === "tool_result") ? "" : withoutPasteMarks(textIn(blocks));
}

export const isCommand = (text: string): boolean => command.test(text);

const isNotice = ({ origin }: Fields): boolean => fieldsOf(origin).kind === "task-notification";

function noticeOf(kind: "began" | "notice", id: string, atMilliseconds: number, content: unknown): Entry {
  const works = worksEndedIn(content);
  return { kind, id, atMilliseconds, ...(works && { works }) };
}

export function entriesOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  const id = textOf(line.uuid) ?? "";
  if (line.isSidechain === true) return [];
  if (line.type === "user" && line.interruptedMessageId !== undefined) return [{ kind: "ended", id, atMilliseconds, how: "interrupted", reason: null, isTemporary: false }];
  const received = receivedText(line);
  if (received) return [{ kind: "received", id, atMilliseconds, text: received, ...(isCommand(received) && { isCommand: true }), ...(line.type === "attachment" && { enteredTurn: true }) }];
  if (line.type === "user" && isNotice(line)) return [noticeOf("began", id, atMilliseconds, fieldsOf(line.message).content)];
  if (line.type !== "assistant") return [];

  const { content, stop_reason: stopReason } = fieldsOf(line.message);
  const blocks = blocksOf(content);
  const ended = (how: "complete" | "failed", reason: string | null, temporary: boolean | "unknown" = false): Entry => ({ kind: "ended", id: `${id}/end`, atMilliseconds, how, reason, isTemporary: temporary });
  if (line.isApiErrorMessage === true) {
    const limit = limitOf(line, atMilliseconds);
    return [{ ...ended("failed", textIn(blocks) || null, isTemporary(line)), ...(limit && { limit }) }];
  }
  const parts = blocks.flatMap((block, index) => partOf(block, `${id}/${index}`, atMilliseconds));
  const reason = textOf(stopReason);
  if (reason === null || goesOn.includes(reason)) return parts;
  return [...parts, complete.includes(reason) ? ended("complete", null) : ended("failed", reason)];
}

function stepOf({ name, input, id: toolUse }: Fields, id: string, atMilliseconds: number): Entry {
  const [tool, given] = [textOf(name) ?? "", fieldsOf(input)];
  const description = wordsOf(given.description);
  const did = description === null ? tools.get(tool)?.didOf(given) : null;
  const call = callIdOf(toolUse);
  return { kind: "step", id, atMilliseconds, title: description ?? tool, doing: doingOf(name, input), ...(did && { did }), ...(call !== null && { call }) };
}

function partOf({ type, text, fields }: Block, id: string, atMilliseconds: number): readonly Entry[] {
  if (type === "text" && text) return [{ kind: "reply", id, atMilliseconds, text }];
  if (type === "tool_use") return [stepOf(fields, id, atMilliseconds)];
  return [];
}

const isTelling = (change: WorkChange): boolean => change.kind !== "answered" || change.work !== null || change.stopped.length > 0;

// An answer of a tool that left nothing running says nothing about the works.
function worksOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  const id = textOf(line.uuid) ?? "";
  const attachment = fieldsOf(line.attachment);
  if (attachment.type === "queued_command" && isNotice(attachment) && line.isSidechain !== true) return [noticeOf("notice", id, atMilliseconds, attachment.prompt)];
  return workChangesIn(line).filter(isTelling).map((change): Entry => ({ kind: "work", id: `${id}/work`, atMilliseconds, change }));
}

// Of the output of a tool, only the receipts leave this file.
function receiptsOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  if (line.type !== "user" || line.isSidechain === true) return [];
  const outputs = blocksOf(fieldsOf(line.message).content).filter(({ type }) => type === "tool_result").map(({ fields }) => textIn(blocksOf(fields.content)));
  return outputs.flatMap(receiptsIn).map((receipt): Entry => ({ kind: "receipt", id: `${textOf(line.uuid) ?? ""}/${receipt}`, atMilliseconds, receipt }));
}

export function createClaudeConversations(home: string, places: ClaudePlaces = createClaudePlaces(home)): Conversations {
  const conversations = conversationsIn(places, {
    uselessWhenLong: uselessInConversation,
    isSubagent: () => false,
    entriesOf,
    worksOf,
    receiptsOf,
    answersOf: answersIn,
    steps: blockSteps(tools),
  });
  return { ...conversations, earlyPlaceOf: createEarlyPlaceOf(places, receivedText) };
}
