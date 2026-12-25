import { type Delivery, reasonTexts } from "../ports/deliveries.ts";
import { type OpenRun, type RunEnd, type RunRules, runCancelledByUser, runReasons } from "../ports/runs.ts";

export function endWhenCardLeaves(run: OpenRun | null): RunEnd | null {
  if (run && run.check !== null) return { state: "cancelled", reason: runReasons.checkLeft, by: "user" };
  if (run?.needsUser) return { state: "cancelled", reason: runReasons.questionClosed, by: "user" };
  return run?.isWaiting ? runCancelledByUser : null;
}

function endAfter({ delivery: { state, reason } }: { readonly delivery: Delivery }): RunEnd | null {
  if (reason?.kind === "botRemoved" || reason?.kind === "botRemovedInDoubt" || reason?.kind === "sentAgain") return null;
  if (state === "cancelled") return runCancelledByUser;
  if (state !== "failed" && state !== "interrupted") return null;
  return { state, reason: reason ? [reasonTexts[reason.kind], reason.detail].filter(Boolean).join(": ") : state, by: "app" };
}

export const runRules: Omit<RunRules, "letGo"> = {
  endNotStarted: { state: "interrupted", reason: runReasons.notStarted, by: "app" },
  endWithBot: { state: "interrupted", reason: runReasons.botRemoved, by: "app" },
  endWithRestore: { state: "cancelled", reason: runReasons.restored, by: "app" },
  endAfter,
};
