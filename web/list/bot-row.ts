import type { InboxLineView } from "../../contract/inbox.ts";
import type { BotDoing, BotView, LastMessage } from "../../contract/team.ts";
import { type AgentRow, elapsedText } from "../agents/rows.ts";
import { joined, lastLine, oneLine } from "../formatted/plain.ts";
import type { ShownLine } from "../inbox/lines.ts";
import type { Face } from "../bots/motion.ts";
import { type BotLimit, limitRowText } from "../limits/text.ts";
import { askedText } from "../permissions/text.ts";
import { backText } from "../reminders/text.ts";
import { stoppedByOf, turnedOffBy } from "../team/bot-orders.ts";
import { botText, startQuestionText } from "../team/text.ts";
import { whenText } from "./time.ts";

export type Mark = "asks" | "problem" | "new";

export type BotRow = {
  // When it comes back by itself, while nothing holds its reminder.
  readonly back: string | null;
  readonly state: string;
  readonly text: string;
  readonly mark: Mark | null;
  readonly face: Face;
  readonly elapsed: string | null;
  readonly when: string | null;
  readonly isStrong: boolean;
  readonly isStep: boolean;
  readonly limit?: BotLimit;
  readonly aboutLimit?: string;
  // Its question is answered in its conversation.
  readonly hasQuestion?: true;
};

export type Line = { readonly line: InboxLineView; readonly shown: ShownLine };
export type Around = { readonly agent: AgentRow | null; readonly lines: readonly Line[]; readonly areAgentsLive: boolean; readonly isPaused?: boolean; readonly now: number; readonly limit?: BotLimit | null; readonly asked?: string | null };

const doingTexts: Readonly<Record<BotDoing, string>> = {
  thinking: "Thinking",
  command: "Running a command",
  reading: "Reading",
  editing: "Editing a file",
  searching: "Searching",
  web: "Using the web",
  message: "Talking to a bot",
  tool: "Using a tool",
};

const changing: readonly BotView["state"]["kind"][] = ["removing", "turningOff", "waiting", "opening"];
const calm = { back: null, mark: null, face: "stopped", elapsed: null, when: null, isStrong: false, isStep: false } as const;

function lastText({ author, text }: LastMessage): string {
  if (author.kind === "bot") return `${author.name}: ${lastLine(text)}`;
  return author.kind === "user" ? `You: ${joined(text)}` : lastLine(text);
}

function reasonOf({ line, shown: { text, notes, items, state } }: Line): string {
  if (text !== null) return text;
  return line.kind === "failed" ? state : (items[0]?.note ?? notes[0] ?? state);
}

function rested({ lastMessage }: BotView, now: number): BotRow {
  if (!lastMessage) return { ...calm, state: "Stopped", text: "Stopped" };
  return { ...calm, state: "Stopped", text: lastText(lastMessage), when: whenText(lastMessage.atMilliseconds, now) };
}

function questionOf({ state, permissions, questions }: BotView, { agent, asked }: Pick<Around, "agent" | "asked">): string | null {
  if (permissions.open) return askedText(permissions.open);
  if (questions.open) return asked ? oneLine(asked) : "Asks you something";
  const atStart = startQuestionText(state);
  if (atStart) return `${atStart} Answer in its terminal.`;
  return agent?.situation === "needsYou" ? agent.message : null;
}

const askedIn = ({ limit, isKnown }: Extract<InboxLineView, { readonly kind: "question" }>, bot: BotView, around: Around): string | null => (limit && isKnown ? "Asks about the limit" : questionOf(bot, around));

function waitingFor(bot: BotView, around: Around): BotRow | null {
  const { agent, lines, now, limit } = around;
  const inPage = bot.questions.open && !bot.permissions.open ? ({ hasQuestion: true } as const) : {};
  const line = lines.find(({ shown }) => shown.tone === "needsYou");
  if (line) {
    const asked = line.line.kind === "question" ? askedIn(line.line, bot, around) : null;
    return { ...calm, state: "Needs you", text: asked ?? reasonOf(line), mark: "asks", face: "asks", elapsed: elapsedText(now - line.line.sinceMilliseconds), isStrong: true, ...(line.line.kind === "question" && inPage), ...(line.line.kind === "question" && line.line.limit && line.line.isKnown && { aboutLimit: line.shown.notes[0] ?? "" }) };
  }
  if (bot.state.kind !== "asking" && agent?.situation !== "needsYou") return null;
  // The app closes the question about the limit by itself. When it can't, the Inbox has a line.
  if (limit && bot.state.kind === "asking" && !bot.permissions.open && !bot.questions.open) return null;
  return { ...calm, state: "Needs you", text: questionOf(bot, around) ?? agent?.message ?? "Answer in its terminal.", mark: "asks", face: "asks", elapsed: agent?.situation === "needsYou" ? agent.elapsed : null, isStrong: true, ...inPage };
}

function problemOf(bot: BotView, { agent, lines, now, limit }: Around): BotRow | null {
  const shown = botText(bot, agent);
  const line = lines.find((one) => one.shown.tone === "error");
  const problem = { ...calm, state: "Has a problem", mark: "problem", face: "problem", isStrong: true } as const;
  const elapsed = line ? elapsedText(now - line.line.sinceMilliseconds) : null;
  if (bot.state.kind === "stuck" || bot.state.kind === "notStarted") return { ...problem, state: shown.text, text: shown.reason ?? shown.text, elapsed };
  if (line) return { ...problem, text: reasonOf(line), elapsed };
  // An agent that stopped at its limit says that it has an error, and it goes on by itself.
  if (agent?.situation === "error" && !limit) return { ...problem, text: agent.message ?? "Its agent stopped with an error.", elapsed: agent.elapsed };
  return agent?.situation === "didNotStart" ? { ...problem, state: "Didn't start", text: "Open its terminal to see why.", elapsed: agent.elapsed } : null;
}

function offText(bot: BotView): string {
  const by = stoppedByOf(bot);
  return by ? turnedOffBy(by) : "Off";
}

// Without the server or without hc nobody knows what an agent does now, so only what was already said remains.
export function botRow(bot: BotView, around: Around): BotRow {
  const { agent, areAgentsLive, now, limit } = around;
  const { state, turn, background, unseenAnswer, lastMessage } = bot;
  if (!areAgentsLive) return state.kind === "off" ? { ...calm, state: "Off", text: offText(bot), face: "off" } : { ...rested(bot, now), state: "Not known", face: "unknown" };
  const urgent = waitingFor(bot, around) ?? problemOf(bot, around);
  if (urgent) return urgent;
  const mark = unseenAnswer ? "new" : null;
  if (state.kind === "off") return { ...calm, state: "Off", text: offText(bot), mark, face: "off" };
  if (changing.includes(state.kind)) return { ...calm, state: botText(bot, agent).text, text: botText(bot, agent).text, mark, face: "awake" };
  if (limit && !unseenAnswer) return { ...calm, state: limitRowText(limit, now), text: limitRowText(limit, now), limit };
  if (turn.kind === "running") {
    const doing = turn.doing === null ? "Working" : doingTexts[turn.doing];
    return { ...calm, state: doing, text: doing, isStep: true, mark, face: turn.doing === "thinking" ? "thinks" : "works", elapsed: agent?.situation === "working" ? agent.elapsed : null };
  }
  if (state.kind === "starting") return { ...calm, state: "Starting", text: "Starting", mark, face: "awake" };
  if (turn.kind === "notKnown") return { ...calm, state: "Not known", text: "Not known", mark, face: "unknown" };
  const back = around.isPaused ? null : backText(bot, now);
  if (unseenAnswer) return { ...calm, back, state: "New answer", text: lastMessage ? lastText(lastMessage) : "New answer", mark, face: "done", when: whenText(unseenAnswer.atMilliseconds, now) };
  const [oldest] = background.kind === "known" ? background.works : [];
  if (oldest) return { ...calm, state: "In the background", text: "In the background", face: "works", elapsed: elapsedText(now - oldest.startedAtMilliseconds) };
  const row = rested(bot, now);
  if (back === null) return row;
  const text = `${back.charAt(0).toUpperCase()}${back.slice(1)}`;
  return { ...row, back, text: lastMessage ? `${text} · ${row.text}` : text };
}

export const shortElapsed = (elapsed: string): string => (elapsed === "under 1 min" ? "< 1 min" : elapsed);

export const spokenState = ({ state }: BotRow): string => `${state.charAt(0).toLowerCase()}${state.slice(1)}`;
