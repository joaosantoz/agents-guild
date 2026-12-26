import type { PairHold } from "../ports/deliveries.ts";

const hour = 60 * 60 * 1000;
const mostInOneHour = 60;
const mostInTwoHours = 120;
export const pairWindowMilliseconds = 2 * hour;

export type PairLimit =
  | { readonly kind: "free" }
  | { readonly kind: "limited"; readonly untilMilliseconds: number }
  | { readonly kind: "held"; readonly sinceMilliseconds: number };

export function limitOfAll(limits: readonly PairLimit[]): PairLimit {
  const [first = { kind: "free" } as const, ...others] = limits;
  return others.reduce((loosest, limit) => {
    if (loosest.kind === "free" || limit.kind === "held") return loosest;
    if (loosest.kind === "held" || limit.kind === "free") return limit;
    return limit.untilMilliseconds < loosest.untilMilliseconds ? limit : loosest;
  }, first);
}

// A time after now is of a clock that was ahead, so it says nothing about the last hours.
export function pairLimitOf(savedTimes: readonly number[], hold: PairHold | null, now: number): PairLimit {
  if (hold && hold.releasedAtMilliseconds === null) return { kind: "held", sinceMilliseconds: hold.heldAtMilliseconds };
  const released = hold?.releasedAtMilliseconds ?? -Infinity;
  const sentAtMilliseconds = savedTimes.filter((time) => time <= now);
  const sinceRelease = sentAtMilliseconds.filter((time) => time > released && time > now - pairWindowMilliseconds);
  if (sinceRelease.length >= mostInTwoHours) return { kind: "held", sinceMilliseconds: now };
  const lastHour = sentAtMilliseconds.filter((time) => time > now - hour).toSorted((one, other) => one - other);
  const oldest = lastHour.at(-mostInOneHour);
  return oldest === undefined ? { kind: "free" } : { kind: "limited", untilMilliseconds: oldest + hour };
}
