const minute = 60 * 1000;
const delays = [minute, 5 * minute];
const longestDelay = 15 * minute;
const mostPermanentFailures = 3;
const longestDoubt = 6 * 60 * minute;

export type Retries = {
  readonly tries: number;
  readonly nextAtMilliseconds: number | null;
  readonly permanentFailures: number;
  readonly unknownSinceMilliseconds: number | null;
};

export const noRetries: Retries = { tries: 0, nextAtMilliseconds: null, permanentFailures: 0, unknownSinceMilliseconds: null };

export type AfterFailure = { readonly end: "tooManyFailures" | "tooLongInDoubt" | null; readonly retries: Retries };

function unknownSince({ unknownSinceMilliseconds: since }: Retries, isTemporary: boolean | "unknown", now: number): number | null {
  if (isTemporary === true) return null;
  return isTemporary === "unknown" ? (since ?? now) : since;
}

function endOf(permanentFailures: number, since: number | null, isTemporary: boolean | "unknown", now: number): AfterFailure["end"] {
  if (permanentFailures >= mostPermanentFailures) return "tooManyFailures";
  return isTemporary === "unknown" && since !== null && now - since >= longestDoubt ? "tooLongInDoubt" : null;
}

export function afterFailure(retries: Retries, isTemporary: boolean | "unknown", now: number): AfterFailure {
  const permanentFailures = retries.permanentFailures + (isTemporary === false ? 1 : 0);
  const unknownSinceMilliseconds = unknownSince(retries, isTemporary, now);
  const end = endOf(permanentFailures, unknownSinceMilliseconds, isTemporary, now);
  const next = end ? { tries: retries.tries, nextAtMilliseconds: null } : { tries: retries.tries + 1, nextAtMilliseconds: now + (delays[retries.tries] ?? longestDelay) };
  return { end, retries: { ...next, permanentFailures, unknownSinceMilliseconds } };
}
