import type { BotModel } from "./model.ts";
import type { BotPermissions } from "./permission.ts";
import type { QueueView } from "./queue.ts";
import type { RestoreView } from "./restores.ts";

export type BotProblem =
  | { readonly kind: "folderMissing" | "conversationUnreadable" | "notOpened" | "agentNotConfigured" | "notOurTerminal" | "terminalsUnavailable" | "unexpected" }
  | { readonly kind: "agentInFolder" | "nameInUse" | "oldTerminal"; readonly address: string };

export type BotState =
  | { readonly kind: "off"; readonly reason: "terminal closed" | "opened too often" | null }
  | { readonly kind: "removing" | "turningOff" | "waiting" | "opening" | "starting" | "notStarted" | "asking" | "ready" }
  | { readonly kind: "stuck"; readonly problem: BotProblem };

export type BackgroundWorkView = { readonly kind: "command" | "subagent"; readonly name: string | null; readonly startedAtMilliseconds: number };

export type BackgroundView = { readonly kind: "notKnown" } | { readonly kind: "known"; readonly total: number; readonly works: readonly BackgroundWorkView[]; readonly keys: readonly string[] };

// The step of a turn. Never the command, the path or the content.
export type BotDoing = "thinking" | "command" | "reading" | "editing" | "searching" | "web" | "message" | "tool";

// "doing" is null when a turn runs and the app doesn't know in which step it is.
export type BotTurn = { readonly kind: "none" | "notKnown" } | { readonly kind: "running"; readonly doing: BotDoing | null };

// The beginning of the text, in one line of up to 200 characters. "self" is the bot of the conversation.
export type LastMessage = {
  readonly author: { readonly kind: "self" | "user" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly atMilliseconds: number;
  readonly text: string;
};

// "entry" is the id of the reply in the conversation.
export type UnseenAnswer = { readonly entry: string; readonly atMilliseconds: number };

// The time of the answer that the page showed, from UnseenAnswer.
export type SeenAnswerRequest = { readonly atMilliseconds: number };

export type BotView = {
  readonly id: number;
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly state: BotState;
  readonly address: string | null;
  readonly background: BackgroundView;
  readonly turn: BotTurn;
  readonly lastMessage: LastMessage | null;
  readonly unseenAnswer: UnseenAnswer | null;
  readonly model: BotModel;
  readonly permissions: BotPermissions;
  readonly oldTerminal: OldTerminalView | null;
};

export type OldTerminalView = LeftOverTerminal & { readonly restoredAtMilliseconds: number };

export type LeftOverTerminal = { readonly address: string; readonly createdAtMilliseconds: number };

export type TeamView = {
  readonly kind: "ready";
  readonly id: string;
  readonly projects: readonly { readonly id: number; readonly name: string; readonly cardPrefix: string }[];
  readonly agents: readonly string[];
  readonly bots: readonly BotView[];
  readonly leftOver: readonly LeftOverTerminal[];
  readonly queue: QueueView;
  readonly restores: readonly RestoreView[];
};

export type TeamState = TeamView | { readonly kind: "unavailable" } | null;

export type NewProjectRequest = { readonly name: string; readonly cardPrefix: string };

export type NewBotRequest = {
  readonly project: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly description: string;
  readonly reusesFolder: boolean;
};

export type CreatedAnswer = { readonly id: number };

export type NewBotAnswer = CreatedAnswer & { readonly instructions: "written" | "kept" | "failed" };

export type RemovalAnswer = { readonly isRemoved: boolean };
