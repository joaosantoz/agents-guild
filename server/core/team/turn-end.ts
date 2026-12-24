import type { ReportedStatus } from "../ports/terminals.ts";
import type { Turn } from "./turn.ts";

const quietMilliseconds = 2000;
const withoutEndMilliseconds = 20_000;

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
