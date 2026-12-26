import type { BotProblem, BotState, BotView, NewBotAnswer } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Situation } from "../agents/situation.ts";

export type Tone = Situation | "off" | "review" | "waits" | "limit";

export type BotText = {
  readonly text: string;
  readonly tone: Tone;
  readonly reason: string | null;
  readonly address: string | null;
};

// The words of a question that the agent asks before it begins.
const startQuestions: Readonly<Record<NonNullable<Extract<BotState, { kind: "asking" }>["question"]>, string>> = {
  folderTrust: "It asks if you trust its folder.",
  login: "It asks for a login.",
};

export const startQuestionText = (state: BotState): string | null => (state.kind === "asking" && state.question ? startQuestions[state.question] : null);

type Simple = Exclude<BotState["kind"], "off" | "stuck" | "ready">;

const simple: Readonly<Record<Simple, Omit<BotText, "address">>> = {
  removing: { text: "Being removed", tone: "starting", reason: null },
  turningOff: { text: "Turning off", tone: "starting", reason: null },
  waiting: { text: "Turning on", tone: "starting", reason: null },
  opening: { text: "Opening its terminal", tone: "starting", reason: null },
  starting: { text: "Starting", tone: "starting", reason: null },
  notStarted: { text: "Didn't start", tone: "didNotStart", reason: "Open its terminal to see why." },
  asking: { text: "Needs you", tone: "needsYou", reason: "Answer in its terminal." },
};

const offReasons: Readonly<Record<NonNullable<Extract<BotState, { kind: "off" }>["reason"]>, string>> = {
  "stopped by a bot": "Another bot turned it off.",
  "terminal closed": "Its terminal was closed.",
  "not opened after a limit": "The app closed the question about the limit, and its terminal didn't open again. Turn it on, and it goes on.",
  "conversation not opened": "The conversation that you chose didn't open. Choose again, or begin a new one.",
  "conversation not chosen": "Its folder has old conversations. Choose one, or begin a new one.",
  "opened too often": "Its agent ended, or couldn't open, 3 times in 10 minutes, so the app stopped opening it. Check that it is installed.",
};

const problems: Readonly<Record<BotProblem["kind"], string>> = {
  folderMissing: "Its folder isn't there anymore, can't be reached, or became a link.",
  conversationUnreadable: "Its last conversation can't be read.",
  conversationMissing: "The conversation that you chose isn't there anymore.",
  conversationOpen: "Its conversation is open in another program. Close it there first.",
  notOpened: "Its terminal didn't open. Check that its agent is installed.",
  agentNotConfigured: "Its agent isn't in the configuration.",
  notOurTerminal: "Its terminal lost the marks of this app, so the app doesn't close it. Close it yourself.",
  terminalsUnavailable: "The terminals didn't answer.",
  unexpected: "Something failed in the server.",
  agentInFolder: "Another agent is open in its folder, inside it or in one that contains it.",
  oldTerminal: "Its old terminal is still open, from before the copy was restored. Close it, and this bot turns on.",
  nameInUse: "Another terminal has the name that this bot uses.",
};

const instructions: Readonly<Record<NewBotAnswer["instructions"], string | null>> = {
  written: null,
  kept: "Its folder already had instructions, and the app didn't change them.",
  failed: "The app couldn't write its instructions in the folder.",
};

export const instructionsText = (name: string, result: NewBotAnswer["instructions"]): string | null => instructions[result] && `${name} was created. ${instructions[result]}`;

function reasonOf(state: BotState, kind: Simple): string | null {
  const question = startQuestionText(state);
  return question ? `${question} ${simple.asking.reason}` : simple[kind].reason;
}

export function botText({ state }: BotView, row: AgentRow | null): BotText {
  if (state.kind === "off") return { text: "Off", tone: "off", reason: state.reason && offReasons[state.reason], address: null };
  if (state.kind === "stuck") return { text: "Has a problem", tone: "error", reason: problems[state.problem.kind], address: "address" in state.problem ? state.problem.address : null };
  const isWorking = state.kind === "starting" && row?.situation === "working";
  const isAsking = state.kind === "asking" && row?.situation === "needsYou";
  if (state.kind !== "ready" && !isWorking && !isAsking) return { ...simple[state.kind], reason: reasonOf(state, state.kind), address: null };
  return { text: row?.text ?? "On", tone: row?.situation ?? "stopped", reason: row?.message ?? (isAsking ? simple.asking.reason : null), address: null };
}

// What a bot that needs the user says is what to do, and not a problem.
export const isProblem = ({ tone }: BotText): boolean => tone !== "needsYou";

export const canTurnOn = ({ state }: BotView): boolean => state.kind === "off";

export const canTurnOff = ({ state }: BotView): boolean => !["off", "turningOff", "removing"].includes(state.kind);

export const canRemove = ({ state }: BotView): boolean => state.kind !== "removing";

export function interruptionText(row: AgentRow | null, areAgentsLive: boolean): string | null {
  if (!areAgentsLive) return "The app doesn't know if its agent is working now.";
  if (row?.situation === "working") return "Its agent is working now, and will be interrupted.";
  if (row?.situation === "needsYou") return "Its agent is waiting for your answer, and will be interrupted.";
  return row?.situation === "withoutStatus" ? "The app doesn't know if its agent is working now." : null;
}

export function oldTerminalQuestion({ name, state }: BotView, address: string): { readonly title: string; readonly text: string; readonly action: string } {
  const next = state.kind === "off" ? `${name} stays off until you turn it on.` : `Then ${name} turns on by itself.`;
  return { title: `Close the old terminal of ${name}?`, text: `The terminal ${address} is from before the copy was restored. A turn may still be running in it, and closing the terminal ends it. ${next}`, action: "Close terminal" };
}

export function botWarning({ state, address }: BotView, rows: readonly AgentRow[], areAgentsLive: boolean): string | null {
  if (state.kind === "off") return null;
  return interruptionText(rows.find((row) => row.address === address) ?? null, areAgentsLive);
}
