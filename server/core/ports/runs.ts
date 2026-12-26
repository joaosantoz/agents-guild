import type { CancelView, CardView, CardWrite } from "./board.ts";
import type { BotStartView } from "./bot-starts.ts";
import type { WaitedCard } from "./card-waits.ts";
import type { SavedChange } from "./deliveries.ts";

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
  notStarted: "the app couldn't start it when the other cards were done",
} as const;

export type OpenRun = { readonly id: number; readonly needsUser: boolean; readonly isWaiting: boolean; readonly canCancel: boolean; readonly waitsForCards: boolean; readonly checkAtStart: number | null; readonly check: "open" | "needs user" | null };

export type RunEnd =
  | { readonly state: "failed" | "interrupted" | "cancelled" | "not finished"; readonly reason: string; readonly by: "user" | "app" }
  | { readonly state: "done" | "not finished" | "waiting"; readonly text: string; readonly by: "bot" };

export const runStartTakenBack: RunEnd = { state: "cancelled", reason: runReasons.startTakenBack, by: "app" };

export const runCancelledByUser: RunEnd = { state: "cancelled", reason: runReasons.cancelledByUser, by: "user" };

// A run that waits for other cards. With nothing missing it goes, or it ends if it can't start anymore.
// A run that a bot started has `start` too, without itself in the numbers.
export type LetGoView = { readonly card: CardView; readonly bot: number; readonly waitsFor: readonly WaitedCard[]; readonly start: StartToLetGo | null };
export type StartToLetGo = { readonly view: BotStartView; readonly startChange: number; readonly nowMilliseconds: number };
export type LetGo = { readonly kind: "wait" } | { readonly kind: "go"; readonly write: CardWrite } | { readonly kind: "end"; readonly end: RunEnd };

export type RunRules = {
  readonly letGo: (view: LetGoView) => LetGo;
  // Where the card goes when the run ends before the bot received it.
  readonly goBack: (view: CancelView) => CardWrite | null;
  readonly endNotStarted: RunEnd;
  readonly endWithBot: RunEnd;
  readonly endWithRestore: RunEnd;
  readonly endAfter: (change: Pick<SavedChange, "delivery">) => RunEnd | null;
};
