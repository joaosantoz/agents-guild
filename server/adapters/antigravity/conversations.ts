import { type Conversations, type Entry, receiptsIn } from "../../core/ports/conversations.ts";
import { conversationsIn, type Format } from "../lines/conversations.ts";
import { ran, type Tool, withFile, wordsOf } from "../lines/did.ts";
import { type Fields, fieldsOf, textOf } from "../lines/fields.ts";
import { timeOfText } from "../lines/page.ts";
import { callOf, type StepFormat } from "../lines/step.ts";
import type { ConversationFile, Places } from "../lines/places.ts";
import { createAntigravityPlaces } from "./places.ts";

const request = /^<USER_REQUEST>\n([\s\S]*?)\n<\/USER_REQUEST>(?:\n<[A-Z_]+>|\s*$)/;
const compact = "/compact";
const stoppedByUser = "context canceled by user";
const endOfTask = /content=Task id "[^"]*" finished with result:/;

// A Map, because the name comes from a file and an object would answer to names such as "constructor".
const tools: ReadonlyMap<string, Tool> = new Map([
  ["run_command", { doing: "command", didOf: (input) => ran(input.CommandLine) }],
  ["read_file", { doing: "reading", didOf: (input) => withFile("read", input.Path) }],
  ["write_file", { doing: "editing", didOf: (input) => withFile("wrote", input.Path) }],
  ["edit_file", { doing: "editing", didOf: (input) => withFile("edited", input.Path) }],
]);

function stepOf({ name, args }: Fields) {
  const [tool, given] = [textOf(name) ?? "", fieldsOf(args)];
  const summary = wordsOf(given.toolSummary);
  const known = tools.get(tool);
  const did = summary === null ? known?.didOf(given) : null;
  return { title: summary ?? tool, doing: known?.doing ?? "tool", ...(did && { did }) } as const;
}

type Step = { readonly line: Fields; readonly id: string; readonly atMilliseconds: number };

const endOf = ({ id, atMilliseconds }: Step, how: "complete" | "interrupted" | "failed", reason: string | null): Entry =>
  ({ kind: "ended", id: `${id}/end`, atMilliseconds, how, reason, isTemporary: how === "failed" ? "unknown" : false });

function endingsOf(step: Step, hasCalls: boolean): readonly Entry[] {
  const { status, error } = step.line;
  const reason = textOf(error);
  if (status === "CANCELED" || reason === stoppedByUser) return [endOf(step, "interrupted", reason)];
  if (status === "ERROR") return [endOf(step, "failed", reason)];
  return hasCalls ? [] : [endOf(step, "complete", null)];
}

function answered(step: Step): readonly Entry[] {
  const { line, id, atMilliseconds } = step;
  if (line.status === "RUNNING") return [];
  const calls = Array.isArray(line.tool_calls) ? line.tool_calls.map(fieldsOf) : [];
  const text = textOf(line.content);
  return [
    ...(text ? [{ kind: "reply", id: `${id}/0`, atMilliseconds, text } as const] : []),
    ...calls.map((call, index) => ({ kind: "step", id: `${id}/${index + 1}`, atMilliseconds, ...stepOf(call) }) as const),
    ...endingsOf(step, calls.length > 0),
  ];
}

function received({ line, id, atMilliseconds }: Step): readonly Entry[] {
  const content = textOf(line.content) ?? "";
  const text = content.match(request)?.[1] ?? content;
  if (!text) return [];
  return [{ kind: "received", id, atMilliseconds, text, ...(text.trim() === compact && { isCommand: true }) }];
}

function entriesOf(line: Fields, atMilliseconds: number): readonly Entry[] {
  const step = { line, id: String(line.step_index), atMilliseconds };
  if (line.type === "USER_INPUT") return received(step);
  if (line.type === "PLANNER_RESPONSE") return answered(step);
  if (line.type === "GENERIC" && line.status === "CANCELED") return [endOf(step, "interrupted", null)];
  if (line.type === "SYSTEM_MESSAGE" && endOfTask.test(textOf(line.content) ?? "")) return [{ kind: "began", id: step.id, atMilliseconds }];
  return [];
}

const receiptsOf = (line: Fields, atMilliseconds: number): readonly Entry[] =>
  line.type === "GENERIC" ? receiptsIn(textOf(line.content) ?? "").map((receipt, index) => ({ kind: "receipt", id: `${String(line.step_index)}/${index}`, atMilliseconds, receipt })) : [];

const wholeSecond = /:\d\d(?:Z|[+-]\d\d:\d\d)$/;

// Antigravity writes only the second. Its end is never before the moment when the terminal opened or the message was typed.
function timeOf({ created_at }: Fields): number | null {
  const time = timeOfText(created_at);
  return time !== null && wholeSecond.test(textOf(created_at) ?? "") ? time + 999 : time;
}

// Where Antigravity writes the result of a step isn't known.
const steps: StepFormat = {
  callIn: ({ tool_calls: calls }, index) => {
    const { name, args } = fieldsOf(Array.isArray(calls) ? calls[index - 1] : null);
    return callOf(null, name, fieldsOf(args), tools.get(textOf(name) ?? ""));
  },
};

const format: Format = {
  steps,
  timeOf,
  uselessWhenLong: [],
  isSubagent: () => false,
  entriesOf,
  receiptsOf,
};

export function createAntigravityConversations(home: string, { fileOf, filesOf }: Places = createAntigravityPlaces(home)): Conversations {
  const findIn = (file: ConversationFile, ...asked: Parameters<Conversations["find"]>) => conversationsIn({ fileOf, filesOf: async () => [file] }, format).find(...asked);
  return {
    ...conversationsIn({ fileOf, filesOf }, format),
    // With the mark in two conversations, nobody knows which one is of the bot.
    find: async (folder, mark, sinceMilliseconds) => {
      const files = await filesOf(folder);
      const found = (await Promise.all(files.map((file) => findIn(file, folder, mark, sinceMilliseconds)))).filter((one) => one !== null);
      return found.length === 1 ? (found[0] ?? null) : null;
    },
  };
}
