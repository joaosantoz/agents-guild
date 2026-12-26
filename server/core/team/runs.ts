import { type Delivery, reasonTexts } from "../ports/deliveries.ts";
import { type OpenRun, type RunEnd, type RunRules, runCancelledByUser, runReasons } from "../ports/runs.ts";

export function endWhenCardLeaves(run: OpenRun | null): RunEnd | null {
  if (run && run.check !== null) return { state: "cancelled", reason: runReasons.checkLeft, by: "user" };
  if (run?.needsUser) return { state: "cancelled", reason: runReasons.questionClosed, by: "user" };
  return run?.isWaiting ? runCancelledByUser : null;
}

function endAfter({ delivery: { state, reason, limit } }: { readonly delivery: Delivery }): RunEnd | null {
  if (reason?.kind === "botRemoved" || reason?.kind === "botRemovedInDoubt" || reason?.kind === "sentAgain") return null;
  if (state === "cancelled") return runCancelledByUser;
  if (state !== "failed" && state !== "interrupted") return null;
  // Who cancels the wait for a limit stops a work that didn't fail, so the run can be tried again as an interrupted one.
  const end = reason?.kind === "gaveUp" && limit ? "interrupted" : state;
  return { state: end, reason: reason ? [reasonTexts[reason.kind], reason.detail].filter(Boolean).join(": ") : state, by: reason?.kind === "stoppedByUser" ? "user" : "app" };
}

export const runRules: Omit<RunRules, "letGo" | "goBack"> = {
  endNotStarted: { state: "interrupted", reason: runReasons.notStarted, by: "app" },
  endWithBot: { state: "interrupted", reason: runReasons.botRemoved, by: "app" },
  endWithRestore: { state: "cancelled", reason: runReasons.restored, by: "app" },
  endAfter,
};
