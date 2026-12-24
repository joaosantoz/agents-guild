import type { CopyProblem, DailyCopy } from "../ports/store.ts";

export const retryAfterMilliseconds = 30 * 60 * 1000;

export type CopyState = {
  readonly copiedDay: string | null;
  readonly nextTryAtMilliseconds: number;
  readonly told: string | null;
};

export type CopyNotice = { readonly kind: "copyFailed" } | { readonly kind: "oldCopiesKept"; readonly problem: CopyProblem };

export type CopyOutcome = DailyCopy | { readonly kind: "failed" };

export const firstCopyState: CopyState = { copiedDay: null, nextTryAtMilliseconds: 0, told: null };

export function dayOf(milliseconds: number): string {
  const date = new Date(milliseconds);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

export const needsCopy = (state: CopyState, nowMilliseconds: number): boolean => state.copiedDay !== dayOf(nowMilliseconds) && nowMilliseconds >= state.nextTryAtMilliseconds;

function noticeOf(outcome: CopyOutcome): CopyNotice | null {
  if (outcome.kind === "failed") return { kind: "copyFailed" };
  return outcome.kind === "made" && outcome.keptOldCopiesBecause ? { kind: "oldCopiesKept", problem: outcome.keptOldCopiesBecause } : null;
}

export function afterCopy(state: CopyState, outcome: CopyOutcome, startedAtMilliseconds: number): { readonly state: CopyState; readonly notice: CopyNotice | null } {
  const notice = noticeOf(outcome);
  const problem = notice && JSON.stringify(notice);
  const told = outcome.kind === "alreadyMade" ? state.told : problem;
  const failed = outcome.kind === "failed";
  return {
    state: {
      copiedDay: failed ? state.copiedDay : dayOf(startedAtMilliseconds),
      nextTryAtMilliseconds: failed ? startedAtMilliseconds + retryAfterMilliseconds : 0,
      told,
    },
    notice: problem === state.told ? null : notice,
  };
}
