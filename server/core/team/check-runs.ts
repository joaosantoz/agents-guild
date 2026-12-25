import type { CardKey } from "../ports/board.ts";
import type { BeginView, CheckEffect, CheckInLine, CheckRunStore, EndedCheckView, HowItEnded, NotRunReason, RunAgainView, WaitingCheck } from "../ports/check-runs.ts";
import type { CheckEnd, CheckResult, CheckRunner, RunningCheck } from "../ports/checks.ts";
import { areNested } from "../ports/folders.ts";
import { type CardRefusal, movedToDone } from "./board.ts";
import type { CheckWorktrees } from "./check-worktrees.ts";
import { stateOfCheck } from "./card-checks.ts";
import { outputOfCheck } from "./check-output.ts";
import { failedCheckText } from "./run-text.ts";

export const mostChecks = 2;
export const mostFailures = 4;
const lookInterval = 5000;

type Taken = Pick<CheckInLine, "card" | "folder">;

export const isInTheWay = (check: Taken) => (other: Taken): boolean => other.card === check.card || areNested(other.folder, check.folder);

// One that can't begin keeps its folder, so a later one in the same folder doesn't pass it.
export function nextChecks<Waiting extends CheckInLine>({ waiting, running, old }: { readonly waiting: readonly Waiting[]; readonly running: readonly Taken[]; readonly old: readonly Taken[] }): readonly Waiting[] {
  const free = waiting.filter((check, index) => ![...running, ...old, ...waiting.slice(0, index)].some(isInTheWay(check)));
  return free.slice(0, Math.max(0, mostChecks - running.length));
}

// `present` is the worktree as it is now, or null if it is another folder or nobody could confirm it.
export function reasonNotToBegin({ check, hasCheck, worktree }: BeginView, identity: string | null, present: { readonly identity: string | null; readonly isConfirmed: boolean }): NotRunReason | null {
  if (!hasCheck) return "check removed";
  const state = stateOfCheck(check, identity);
  if (state === "notConfirmed") return "check not confirmed";
  if (identity === null) return "folder not found";
  if (state !== "ready") return "folder changed";
  if (worktree === null) return null;
  if (present.identity === null) return "folder not found";
  return present.isConfirmed && present.identity === worktree.identity ? null : "folder changed";
}

function howOf(end: CheckEnd): HowItEnded {
  if (end.kind === "passed" || end.kind === "cut") return { state: end.kind };
  if (end.kind === "timeLimit") return { state: "failed", ending: "time limit" };
  if (end.kind === "failed") return { state: "failed", ending: "exit code", code: end.exitCode };
  if (end.kind === "signal") return { state: "failed", ending: "signal", code: end.signal };
  const reasons = { notFound: "command not found", folderChanged: "folder changed", notStarted: "not started" } as const;
  return { state: "did not run", ending: reasons[end.kind] };
}

// All that the end of a command does is decided here, in the transaction that saves it.
export function effectOfCheck({ end, output }: Pick<CheckResult, "end" | "output">, { key, run, card, command, folder, isWorktree, allowsWorktree, result, isByUser, earlierFailures }: EndedCheckView): CheckEffect {
  const how = howOf(end);
  if (how.state === "passed") return { how, next: { kind: "end", end: { state: "done", text: result, by: "bot" }, write: movedToDone(card) } };
  const failures = earlierFailures + 1;
  if (how.state !== "failed" || isByUser || failures >= mostFailures) return { how, next: { kind: "ask" } };
  return { how, next: { kind: "return", text: failedCheckText({ key, run, how, command, folder, isWorktree, allowsWorktree, output, failures, mostFailures }) } };
}

export type RunAgainRefusal = Extract<CardRefusal, { readonly kind: "stale" }> | { readonly kind: "checkNotPending" | "checkChanged" | "checkNotConfirmed" | "worktreeNotAllowed" };

export function decideRunAgain({ card, run, check, isInWorktree }: RunAgainView, asked: { readonly version: number; readonly check: number }, identity: string | null): { readonly kind: "runAgain"; readonly check: number } | RunAgainRefusal {
  if (card.version !== asked.version) return { kind: "stale", card };
  if (run?.check !== "needs user") return { kind: "checkNotPending" };
  if (check?.id !== asked.check) return { kind: "checkChanged" };
  if (isInWorktree && !check.allowsWorktree) return { kind: "worktreeNotAllowed" };
  return stateOfCheck(check, identity) === "ready" ? { kind: "runAgain", check: check.id } : { kind: "checkNotConfirmed" };
}

export type CheckRunsOptions = {
  readonly store: CheckRunStore;
  readonly runner: CheckRunner;
  readonly worktrees: Pick<CheckWorktrees, "find">;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

export type CheckRuns = ReturnType<typeof createCheckRuns>;

export function createCheckRuns({ store, runner, worktrees, now, after, onChange, onError }: CheckRunsOptions) {
  const running = new Map<number, Taken & { readonly check: RunningCheck; readonly settled: Promise<void> }>();
  // Their worktree is being looked at. The row still waits, so a stop of the user or of the server changes nothing else.
  const looking = new Map<number, Taken & { readonly settled: Promise<void> }>();
  let isStopped = false;
  let cancel: (() => void) | null = null;

  const identityOf = (folder: string | null) => (folder === null ? null : runner.identityOf(folder));

  function end(id: number, result: CheckResult): void {
    const output = outputOfCheck(result.output);
    store.endCheck(id, { output, left: result.left }, (view) => effectOfCheck({ end: result.end, output }, view), now());
    onChange();
  }

  async function isSameWorktree({ base, worktree }: WaitingCheck): Promise<boolean> {
    if (worktree === null) return false;
    const found = await worktrees.find(base, worktree.folder);
    return found.kind === "worktree" && found.identity === worktree.identity;
  }

  async function beginInWorktree(waiting: WaitingCheck): Promise<void> {
    try {
      const isConfirmed = await isSameWorktree(waiting);
      looking.delete(waiting.id);
      if (isStopped) return;
      begin(waiting, isConfirmed);
      look();
    } catch (error) {
      looking.delete(waiting.id);
      onError(error);
    }
  }

  function prepare(waiting: WaitingCheck): void {
    if (waiting.worktree === null) return begin(waiting, false);
    looking.set(waiting.id, { card: waiting.card, folder: waiting.folder, settled: beginInWorktree(waiting) });
  }

  function begin({ id, card }: CheckInLine, isConfirmed: boolean): void {
    const check = store.beginCheck(id, (view) => reasonNotToBegin(view, identityOf(view.botFolder), { identity: identityOf(view.worktree?.folder ?? null), isConfirmed }), now());
    onChange();
    if (!check) return;
    let hasProcess = false;
    const command = runner.run(check, (process) => {
      store.saveProcess(id, process);
      hasProcess = true;
    });
    const settled = command.ended
      .catch((error: unknown): CheckResult => {
        onError(error);
        return hasProcess ? { end: { kind: "cut" }, output: "", left: null } : { end: { kind: "notStarted" }, output: "", left: 0 };
      })
      .then((result) => {
        running.delete(id);
        end(id, result);
      })
      .catch(onError)
      .then(look);
    running.set(id, { card, folder: check.folder, check: command, settled });
  }

  // A process that is still there holds only its own card and folder.
  function oldProcessesFor(waiting: readonly CheckInLine[]): readonly Taken[] {
    return store.oldProcesses().filter((old) => {
      if (running.has(old.id) || !waiting.some(isInTheWay(old))) return false;
      if (runner.isAlive(old.process)) return true;
      store.processGone(old.id);
      return false;
    });
  }

  function lookAtAll(): boolean {
    const open = store.runningChecks();
    running.forEach(({ check }, id) => {
      if (!open.includes(id)) check.stop();
    });
    // The server that ran it stopped, or the end couldn't be saved.
    open.filter((id) => !running.has(id)).forEach((id) => end(id, { end: { kind: "cut" }, output: "", left: null }));
    const waiting = store.waitingChecks().filter(({ id }) => !looking.has(id));
    if (waiting.length) nextChecks({ waiting, running: [...running.values(), ...looking.values()], old: oldProcessesFor(waiting) }).forEach(prepare);
    return waiting.length > 0 || running.size > 0 || looking.size > 0;
  }

  function look(): void {
    if (isStopped) return;
    cancel?.();
    cancel = null;
    let isPending = true;
    try {
      isPending = lookAtAll();
    } catch (error) {
      onError(error);
    }
    if (isPending) cancel = after(lookInterval, look);
  }

  return {
    look,

    stop: async (): Promise<void> => {
      isStopped = true;
      cancel?.();
      const all = [...running.values()];
      all.forEach(({ check }) => check.stop());
      await Promise.all([...all, ...looking.values()].map(({ settled }) => settled));
    },

    runAgain: (key: CardKey, asked: { readonly version: number; readonly check: number }) => {
      const result = store.runCheckAgain(key, (view) => decideRunAgain(view, asked, identityOf(view.botFolder)), now());
      if (result.kind === "asked") {
        onChange();
        look();
      }
      return result;
    },

    stopCheck: (key: CardKey, run: number) => {
      const result = store.stopCheck(key, run, now());
      if (result === "stopped") {
        onChange();
        look();
      }
      return result;
    },
  };
}
