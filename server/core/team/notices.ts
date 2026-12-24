import type { Delivery, DeliveryState, Reason } from "./delivery.ts";

const toldStates = ["unconfirmed", "failed", "interrupted", "cancelled"] as const satisfies readonly DeliveryState[];
const toldTry = 3;

export type Notice = {
  readonly bot: number;
  readonly delivery: number;
  readonly kind: (typeof toldStates)[number] | "thirdTry" | "arrivedLate";
  readonly reason: Reason | null;
};

function kindOf(before: Delivery, after: Delivery, arrivedLate: boolean): Notice["kind"] | null {
  if (arrivedLate) return "arrivedLate";
  if (after.reason?.kind === "cancelledByAuthor") return null;
  if (before.state !== after.state) return toldStates.find((state) => state === after.state) ?? null;
  return before.retries.tries < toldTry && after.retries.tries >= toldTry ? "thirdTry" : null;
}

export function noticeOf(before: Delivery, after: Delivery, arrivedLate: boolean): Notice | null {
  const kind = kindOf(before, after, arrivedLate);
  return kind && after.author.kind === "bot" ? { bot: after.author.bot, delivery: after.id, kind, reason: after.reason } : null;
}
