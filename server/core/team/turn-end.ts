import type { ReportedStatus } from "../ports/terminals.ts";
import type { Turn } from "./turn.ts";

const quietMilliseconds = 2000;
const withoutEndMilliseconds = 20_000;
// From the key of a Stop to the moment when the agent stops, and to the line that it writes about it.
export const longestWayOfStop = 30_000;

// A Stop that the agent ignored doesn't explain what ends its turn later.
export const isEndOfStop = (askedAtMilliseconds: number | null, endedAt: readonly number[]): boolean =>
  askedAtMilliseconds !== null && endedAt.some((time) => time >= askedAtMilliseconds && time - askedAtMilliseconds <= longestWayOfStop);

export type Stillness = {
  readonly status: ReportedStatus["state"] | null;
  readonly statusChangedAtMilliseconds: number;
  readonly conversationChangedAtMilliseconds: number;
};

export const hasStopped = (status: ReportedStatus["state"] | null): boolean => status === "idle" || status === "done" || status === "error";

export function isTurnOver(turn: Turn, { status, statusChangedAtMilliseconds, conversationChangedAtMilliseconds }: Stillness, now: number): boolean {
  if (!hasStopped(status) || turn.kind === "absent") return false;
  const stillFor = now - Math.max(statusChangedAtMilliseconds, conversationChangedAtMilliseconds);
  return stillFor >= (turn.kind === "open" ? withoutEndMilliseconds : quietMilliseconds);
}
