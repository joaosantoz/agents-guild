import type { OpenRun, RunEnd } from "../ports/runs.ts";

export const endWithBot: RunEnd = { state: "interrupted", reason: "botRemoved", by: "app" };
export const endWithRestore: RunEnd = { state: "cancelled", reason: "restored", by: "app" };

export function endWhenCardLeaves(run: OpenRun | null): RunEnd | null {
  if (run?.needsUser) return { state: "cancelled", reason: "questionClosed", by: "user" };
  return run?.isWaiting ? { state: "cancelled", reason: "cancelledByUser", by: "user" } : null;
}
