import type { CopyProblem, DailyCopy, Store } from "../ports/store.ts";

export const checkEveryMilliseconds = 60 * 1000;
export const retryAfterMilliseconds = 30 * 60 * 1000;

export type CopyState = {
  readonly copiedDay: string | null;
  readonly nextTryAtMilliseconds: number;
  readonly told: string | null;
  readonly failure: string | null;
};

export type FailedCopy = { readonly reason: string; readonly lastGoodDay: string | null };

export type CopyFollower = { readonly failed: () => FailedCopy | null; readonly stop: () => void };

export type CopyNotice = { readonly kind: "copyFailed"; readonly reason: string } | { readonly kind: "oldCopiesKept"; readonly problem: CopyProblem };

export type CopyOutcome = DailyCopy | { readonly kind: "failed"; readonly reason: string };

export const firstCopyState: CopyState = { copiedDay: null, nextTryAtMilliseconds: 0, told: null, failure: null };

export function dayOf(milliseconds: number): string {
  const date = new Date(milliseconds);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

export const needsCopy = (state: CopyState, nowMilliseconds: number): boolean => state.copiedDay !== dayOf(nowMilliseconds) && nowMilliseconds >= state.nextTryAtMilliseconds;

function noticeOf(outcome: CopyOutcome): CopyNotice | null {
  if (outcome.kind === "failed") return { kind: "copyFailed", reason: outcome.reason };
  return outcome.kind === "made" && outcome.keptOldCopiesBecause ? { kind: "oldCopiesKept", problem: outcome.keptOldCopiesBecause } : null;
}

export function afterCopy(state: CopyState, outcome: CopyOutcome, startedAtMilliseconds: number): { readonly state: CopyState; readonly notice: CopyNotice | null } {
  const notice = noticeOf(outcome);
  const problem = notice && (notice.kind === "copyFailed" ? notice.kind : JSON.stringify(notice.problem));
  const told = outcome.kind === "alreadyMade" ? state.told : problem;
  const failed = outcome.kind === "failed";
  return {
    state: {
      copiedDay: failed ? state.copiedDay : dayOf(startedAtMilliseconds),
      nextTryAtMilliseconds: failed ? startedAtMilliseconds + retryAfterMilliseconds : 0,
      told,
      failure: failed ? outcome.reason : null,
    },
    notice: problem === state.told ? null : notice,
  };
}

export type DailyCopyOptions = {
  readonly copy: Store["copyDaily"];
  readonly lastGoodCopy: Store["lastGoodCopy"];
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly tell: (notice: CopyNotice) => void;
  readonly onChange: () => void;
};

export function followDailyCopy({ copy, lastGoodCopy, now, after, tell, onChange }: DailyCopyOptions): CopyFollower {
  let state = firstCopyState;
  let failed: FailedCopy | null = null;
  let isStopped = false;
  let cancel: (() => void) | null = null;

  // The reason of the failure can also stop this reading, as when the folder can't be opened.
  const lastGoodDay = async (today: string): Promise<string | null> => {
    try {
      return await lastGoodCopy(today);
    } catch {
      return state.copiedDay;
    }
  };
  const copyNow = async (startedAtMilliseconds: number) => {
    const outcome = await copy(dayOf(startedAtMilliseconds)).catch((error: unknown): CopyOutcome => ({ kind: "failed", reason: error instanceof Error ? error.message : String(error) }));
    const next = afterCopy(state, outcome, startedAtMilliseconds);
    state = next.state;
    if (next.notice) tell(next.notice);
    const before = failed;
    failed = state.failure === null ? null : { reason: state.failure, lastGoodDay: await lastGoodDay(dayOf(startedAtMilliseconds)) };
    if (before !== failed) onChange();
  };
  const check = async () => {
    const nowMilliseconds = now();
    if (needsCopy(state, nowMilliseconds)) await copyNow(nowMilliseconds);
    if (!isStopped) cancel = after(checkEveryMilliseconds, () => void check());
  };

  void check();
  return {
    failed: () => failed,
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
