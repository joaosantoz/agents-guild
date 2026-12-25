import type { SavedChange } from "./deliveries.ts";

export const runReasons = {
  cancelledByUser: "cancelled by the user",
  startedAgain: "started again by the user",
  checkLeft: "taken out of Doing by the user before its Check passed",
  questionClosed: "question closed by the user",
  botRemoved: "bot removed",
  restored: "restored from a copy",
  withoutResult: "ended without a result",
} as const;

export type OpenRun = { readonly id: number; readonly needsUser: boolean; readonly isWaiting: boolean; readonly canCancel: boolean; readonly checkAtStart: number | null; readonly check: "open" | "needs user" | null };

export type RunEnd =
  | { readonly state: "failed" | "interrupted" | "cancelled" | "not finished"; readonly reason: string; readonly by: "user" | "app" }
  | { readonly state: "done" | "not finished"; readonly text: string; readonly by: "bot" };

export const runCancelledByUser: RunEnd = { state: "cancelled", reason: runReasons.cancelledByUser, by: "user" };

export type RunRules = {
  readonly endWithBot: RunEnd;
  readonly endWithRestore: RunEnd;
  readonly endAfter: (change: Pick<SavedChange, "delivery">) => RunEnd | null;
};
