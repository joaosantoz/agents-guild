import type { Doing, News, TurnRead, Written } from "../../core/ports/background.ts";
import { blocksOf, type Fields, fieldsOf, textOf } from "../lines/fields.ts";
import { timeIn } from "../lines/page.ts";
import { entriesOf, isCommand } from "./conversations.ts";

const longestLooked = 2000;
const shellTexts = /^\s*<bash-(?:input|stdout|stderr)>/;
const guildCommand = /(?:^|[\s;&|(])(?:'[^'\n]*\/bin\/(?:guild|team)'|"[^"\n]*\/bin\/(?:guild|team)"|[^\s'"]*\/bin\/(?:guild|team))\s+(?:message\s+(?!(?:list|cancel)\b)|room\s+write\b)/;

const kinds: ReadonlyMap<string, Doing> = new Map([
  ["Bash", "command"],
  ["PowerShell", "command"],
  ["Read", "reading"],
  ["NotebookRead", "reading"],
  ["Edit", "editing"],
  ["MultiEdit", "editing"],
  ["Write", "editing"],
  ["NotebookEdit", "editing"],
  ["Grep", "searching"],
  ["Glob", "searching"],
  ["LS", "searching"],
  ["WebFetch", "web"],
  ["WebSearch", "web"],
]);

// The input is read only here, to know if a command writes to another bot. It never leaves this function.
function doingOf(name: unknown, input: unknown): Doing {
  const kind = kinds.get(textOf(name) ?? "") ?? "tool";
  const command = kind === "command" ? (textOf(fieldsOf(input).command) ?? "").slice(0, longestLooked) : "";
  return guildCommand.test(command) ? "message" : kind;
}

function withCall(turn: TurnRead | null, id: unknown, name: unknown, input: unknown): TurnRead | null {
  const [call, calls] = [textOf(id), turn?.kind === "running" ? turn.calls : []];
  if (!call || calls.some((open) => open.id === call)) return turn;
  return { kind: "running", calls: [...calls, { id: call, doing: doingOf(name, input) }] };
}

function afterAnswer(turn: TurnRead | null, line: Fields): TurnRead | null {
  const blocks = blocksOf(fieldsOf(line.message).content);
  const calls = blocks.filter(({ type }) => type === "tool_use");
  if (calls.length) return calls.reduce((after, { fields }) => withCall(after, fields.id, fields.name, fields.input), turn);
  // A thought comes in a line of its own, before the text, and already has the end of the turn.
  const isThought = !blocks.some(({ type }) => type === "text");
  if (!isThought && entriesOf(line, 0).at(-1)?.kind === "ended") return { kind: "ended" };
  // Claude Code writes the start of a call before the thought that came first.
  return turn?.kind === "running" ? turn : { kind: "running", calls: [] };
}

function afterUserLine(turn: TurnRead | null, line: Fields): TurnRead | null {
  const answered = blocksOf(fieldsOf(line.message).content).flatMap(({ type, fields }) => (type === "tool_result" ? [textOf(fields.tool_use_id)] : []));
  if (answered.length) return turn?.kind === "running" ? { kind: "running", calls: turn.calls.filter(({ id }) => !answered.includes(id)) } : turn;
  const entry = entriesOf(line, 0).at(-1);
  if (entry?.kind === "ended") return { kind: "ended" };
  const begins = entry?.kind === "began" || (entry?.kind === "received" && !isOfTerminal(entry.text));
  return begins ? { kind: "running", calls: [] } : turn;
}

// Null means that the app doesn't know in which step the turn is.
export function turnAfter(turn: TurnRead | null, line: Fields): TurnRead | null {
  if (line.isSidechain === true) return turn;
  if (line.type === "call-started") return withCall(turn, line.toolUseId, line.name, line.input);
  if (line.type === "assistant") return afterAnswer(turn, line);
  return line.type === "user" ? afterUserLine(turn, line) : turn;
}

const isOfTerminal = (text: string): boolean => isCommand(text) || shellTexts.test(text);

// The last text of the bot and what it received after it, and the last answer that ended a turn well.
export function newsIn(lines: readonly Fields[]): News {
  let written: readonly Written[] = [];
  let answer: News["answer"] = null;
  for (const line of lines) {
    const time = timeIn(line);
    if (time === null) continue;
    const entries = entriesOf(line, time);
    for (const entry of entries) {
      if (entry.kind === "received" && !isOfTerminal(entry.text)) written = [...written, { kind: "received", atMilliseconds: time, text: entry.text }];
      if (entry.kind === "reply") written = [{ kind: "reply", atMilliseconds: time, text: entry.text }];
    }
    const reply = entries.findLast(({ kind }) => kind === "reply");
    const end = entries.at(-1);
    if (reply && end?.kind === "ended" && end.how === "complete") answer = { entry: reply.id, atMilliseconds: time };
  }
  return { written, answer };
}
