import type { CancelView, CardView, CardWrite, StartView } from "./board.ts";
import type { BotStartView } from "./bot-starts.ts";
import type { NamedWait, WaitedCard } from "./card-waits.ts";
import { reasonTexts, type SavedChange } from "./deliveries.ts";

export const runReasons = {
  cancelledByUser: "cancelled by the user",
  startedAgain: "started again by the user",
  checkLeft: "taken out of Doing by the user before its Check passed",
  questionClosed: "question closed by the user",
  botRemoved: "bot removed",
  restored: "restored from a copy",
  withoutResult: "ended without a result",
  botChanged: "given to another bot while it waited for other cards",
  approvalTaken: "approval taken back while it waited for other cards",
  botBeingRemoved: "the bot was being removed when the other cards were done",
  startTakenBack: "the bot that started it lost the permission to start cards",
  startNotAllowed: "the bot could no longer start it when the other cards were done",
  waitNotSaved: "it couldn't wait for another card",
  botArchived: "the user archived the bot",
  notStarted: "the app couldn't start it when the other cards were done",
} as const;

export type OpenRun = { readonly id: number; readonly needsUser: boolean; readonly isWaiting: boolean; readonly canCancel: boolean; readonly waitsForCards: boolean; readonly checkAtStart: number | null; readonly check: "open" | "needs user" | null };

export type RunEnd =
  | { readonly state: "failed" | "interrupted" | "cancelled" | "not finished"; readonly reason: string; readonly by: "user" | "app" }
  | { readonly state: "done" | "not finished" | "waiting"; readonly text: string; readonly by: "bot" };

export const runStoppedByUser: RunEnd = { state: "interrupted", reason: reasonTexts.stoppedByUser, by: "user" };
export const runStartTakenBack: RunEnd = { state: "cancelled", reason: runReasons.startTakenBack, by: "app" };

export const runBotArchived: RunEnd = { state: "cancelled", reason: runReasons.botArchived, by: "user" };
export const runCancelledByUser: RunEnd = { state: "cancelled", reason: runReasons.cancelledByUser, by: "user" };

// A run that waits for other cards. With nothing missing it goes, or it ends if it can't start anymore.
// A run that a bot started has `start` too, without itself in the numbers.
// `goesOn` is a run after a wait that its bot asked for, so no new start of the user lets a fixed card move.
export type LetGoView = { readonly card: CardView; readonly bot: number; readonly goesOn: boolean; readonly waitsFor: readonly WaitedCard[]; readonly start: StartToLetGo | null };
export type StartToLetGo = { readonly view: BotStartView; readonly startChange: number };
export type LetGo = { readonly kind: "wait" } | { readonly kind: "go"; readonly write: CardWrite } | { readonly kind: "end"; readonly end: RunEnd };

// A run that ended to wait for another card, read after its end. `asBot` is there when a bot started it.
export type GoOnView = { readonly start: StartView; readonly asBot: BotStartView | null; readonly bot: number; readonly wait: NamedWait };
export type GoOn = { readonly kind: "goOn"; readonly text: string; readonly check: number | null; readonly adds: boolean } | { readonly kind: "refused"; readonly end: RunEnd };

export type RunRules = {
  readonly letGo: (view: LetGoView) => LetGo;
  // Where the card goes when the run ends before the bot received it.
  readonly goBack: (view: CancelView) => CardWrite | null;
  readonly endNotStarted: RunEnd;
  readonly endWithBot: RunEnd;
  readonly endWithRestore: RunEnd;
  readonly endAfter: (change: Pick<SavedChange, "delivery">) => RunEnd | null;
};
