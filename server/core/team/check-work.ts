import type { OldProcess, SavedCheckRun } from "../ports/check-runs.ts";
import type { CheckRunner } from "../ports/checks.ts";
import { isInTheWay, mostFailures } from "./check-runs.ts";

export type CheckSight = Pick<CheckRunner, "path" | "limitMilliseconds"> & { readonly oldProcesses: () => readonly OldProcess[] };

const commandOf = ({ check, command, folder, isWorktree }: SavedCheckRun) => ({ check, command, folder, isWorktree });

// Before a command begins it can leave nothing open. After that, only a count of 0 says that everything ended.
const mayBeOpen = ({ startedAtMilliseconds, left }: SavedCheckRun): boolean => startedAtMilliseconds !== null && left !== 0;

const runOf = (saved: SavedCheckRun) => ({ ...commandOf(saved), startedAtMilliseconds: saved.startedAtMilliseconds ?? 0, endedAtMilliseconds: saved.endedAtMilliseconds ?? 0, mayBeOpen: mayBeOpen(saved), output: saved.output });

function endingOf({ how }: SavedCheckRun) {
  if (how?.state !== "failed" || how.ending === "time limit") return { kind: "timeLimit" } as const;
  return how.ending === "signal" ? ({ kind: "signal", signal: how.code } as const) : ({ kind: "exitCode", code: how.code } as const);
}

const failedRunOf = (saved: SavedCheckRun) => ({ ...runOf(saved), ending: endingOf(saved) });

const reasons = { "check removed": "checkRemoved", "check not confirmed": "checkNotConfirmed", "folder not found": "folderNotFound", "folder changed": "folderChanged", "not started": "notStarted" } as const;

export const afterFailedCheck = <Now>(saved: SavedCheckRun, now: Now) => ({ kind: "afterFailedCheck", failures: saved.failures, mostFailures, last: failedRunOf(saved), now }) as const;

function pendingOf(saved: SavedCheckRun, { limitMilliseconds, oldProcesses }: CheckSight) {
  const { startedAtMilliseconds, result } = saved;
  const check = commandOf(saved);
  if (startedAtMilliseconds !== null) return { kind: "checking", check: { ...check, startedAtMilliseconds }, limitMilliseconds, result } as const;
  const old = oldProcesses().find(isInTheWay(saved));
  return old ? ({ kind: "oldCommandOpen", check, process: old.process.number, result } as const) : ({ kind: "checkWaits", check, result } as const);
}

export function stateOfCheckRun(saved: SavedCheckRun, sight: CheckSight) {
  const { how, result, failures, isByUser } = saved;
  if (how === null) return pendingOf(saved, sight);
  const endedAtMilliseconds = saved.endedAtMilliseconds ?? 0;
  if (how.state === "failed") return { kind: "checkFailed", failures, mostFailures, wasRunByUser: isByUser, last: failedRunOf(saved), result } as const;
  if (how.state === "passed") return { kind: "donePassed", endedAtMilliseconds, check: runOf(saved), result } as const;
  if (how.state !== "did not run") return { kind: how.state === "cut" ? "checkCut" : "checkStopped", endedAtMilliseconds, check: commandOf(saved), mayBeOpen: mayBeOpen(saved), result } as const;
  const reason = how.ending === "command not found" ? ({ kind: "commandNotFound", path: sight.path, output: saved.output, mayBeOpen: mayBeOpen(saved) } as const) : ({ kind: reasons[how.ending] } as const);
  return { kind: "checkDidNotRun", endedAtMilliseconds, reason, worktree: saved.isWorktree ? saved.folder : null, result } as const;
}
