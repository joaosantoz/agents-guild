import type { AgentLimit, Delivery, Line } from "../ports/deliveries.ts";
import { isWaitingToTryAgain } from "./delivery.ts";

// Claude Code goes on by itself up to 95 s after the end of its limit, so the app waits longer than that.
export const graceMilliseconds = 3 * 60_000;
export const spaceMilliseconds = 20_000;

export type LimitWait = { readonly untilMilliseconds: number | null; readonly nextAtMilliseconds: number };

export function hourOf(limit: AgentLimit | null, now: number): number | null {
  if (!limit || limit.overAtMilliseconds !== null || limit.untilMilliseconds === null) return null;
  return now < limit.untilMilliseconds ? limit.untilMilliseconds : null;
}

type Held = Pick<Line, "limit" | "wasHeldByLimit">;

// Also an hour that passed, because the agents may be going on by themselves just after it. A limit that ended before its hour has none.
function endOf(limit: AgentLimit | null): number | null {
  if (!limit || limit.untilMilliseconds === null) return null;
  return limit.overAtMilliseconds === null || limit.overAtMilliseconds >= limit.untilMilliseconds ? limit.untilMilliseconds : null;
}

const graceAfter = (end: number, awakeSince: number): number => Math.max(end, awakeSince) + graceMilliseconds;

function spaceIn(limit: AgentLimit | null, now: number): number {
  const woke = limit?.wokeAtMilliseconds ?? null;
  // A clock that went back leaves a time in the future.
  return woke === null || woke > now ? -Infinity : woke + spaceMilliseconds;
}

function waitUntil(end: number, next: number, now: number): LimitWait | null {
  return next === -Infinity ? null : { untilMilliseconds: now < end ? end : null, nextAtMilliseconds: next };
}

function waitOfTry({ limit: own }: Delivery, { limit }: Held, awakeSince: number, now: number): LimitWait | null {
  if (!own || own.next === "now") return null;
  const end = Math.max((own.next === "hour" ? own.untilMilliseconds : null) ?? -Infinity, endOf(limit) ?? -Infinity);
  return waitUntil(end, Math.max(end === -Infinity ? end : graceAfter(end, awakeSince), spaceIn(limit, now)), now);
}

// A click leaves no reason. A send that the terminal refused and a text to go on after a crash have one.
const wasTriedNow = ({ retries: { nextAtMilliseconds: tried }, reason }: Delivery, limit: AgentLimit | null): boolean =>
  reason === null && tried !== null && tried >= (limit?.sinceMilliseconds ?? Infinity);

function waitOfMessage(delivery: Delivery, { limit, wasHeldByLimit }: Held, awakeSince: number, now: number): LimitWait | null {
  if (wasTriedNow(delivery, limit)) return null;
  const end = endOf(limit) ?? -Infinity;
  if (wasHeldByLimit) return waitUntil(end, Math.max(end === -Infinity ? end : graceAfter(end, awakeSince), spaceIn(limit, now)), now);
  return waitUntil(end, end + graceMilliseconds, now);
}

export function waitOfLimit(delivery: Delivery, held: Held, awakeSince: number, now: number): LimitWait | null {
  const wait = isWaitingToTryAgain(delivery) ? waitOfTry(delivery, held, awakeSince, now) : waitOfMessage(delivery, held, awakeSince, now);
  return wait && now < wait.nextAtMilliseconds ? wait : null;
}

// Only an answer proves that the account works again: of a message sent after the limit, of a turn that the limit had stopped, or of any turn after the hour.
export function endsLimit({ marks, limit: own }: Delivery, limit: AgentLimit, now: number): boolean {
  if (limit.sinceMilliseconds === null || limit.overAtMilliseconds !== null) return false;
  if (limit.untilMilliseconds !== null && now >= limit.untilMilliseconds) return true;
  return Math.max(marks.at(-1)?.sendingAtMilliseconds ?? 0, own?.of === "account" ? own.refusedAtMilliseconds : 0) >= limit.sinceMilliseconds;
}
