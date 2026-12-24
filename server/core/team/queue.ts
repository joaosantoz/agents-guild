import type { Choice, Delivery, Line } from "../ports/deliveries.ts";
import type { TeamRules } from "../ports/rooms.ts";
import { afterEvent, isWaitingToTryAgain } from "./delivery.ts";
import { textOfNotice } from "./notices.ts";
import { nextDelivery, obstacleOf, type Situation } from "./obstacles.ts";
import { type PairLimit, pairLimitOf, pairWindowMilliseconds } from "./pairs.ts";
import { callsOf, refusalOfCallAgain } from "./room-calls.ts";
import { roomTextOf } from "./room-text.ts";

export type Seen = Pick<Situation, "hasTypedText" | "terminal" | "status"> & { readonly session: number; readonly isReady: boolean };

export const deliveryRules: TeamRules = {
  cancelledByAuthor: (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "author" }, now),
  botRemoved: (delivery, now) => afterEvent(delivery, { kind: "botRemoved" }, now),
  sendDoubted: (delivery, now) => afterEvent(delivery, { kind: "sendDoubted" }, now),
  textOfNotice,
  pairWindowMilliseconds,
  rooms: {
    callsOf,
    roomTextOf,
    refusalOfCallAgain,
    roomRemoved: (delivery, now) => afterEvent(delivery, { kind: "roomClosed", because: "roomRemoved" }, now),
    leftRoom: (delivery, now) => afterEvent(delivery, { kind: "roomClosed", because: "leftRoom" }, now),
  },
};

function failedTurnsInRow({ lastTurns, wentOnAtMilliseconds }: Line): number {
  const firstOther = lastTurns.findIndex(({ hasFailed, endedAtMilliseconds }) => !hasFailed || endedAtMilliseconds <= (wentOnAtMilliseconds ?? -Infinity));
  return firstOther === -1 ? lastTurns.length : firstOther;
}

function candidatesOf({ open, waiting }: Line): readonly Delivery[] {
  if (!open) return waiting;
  return isWaitingToTryAgain(open) ? [open] : [];
}

export function chooseDelivery(line: Line, seen: Seen, mark: string, now: number): Choice {
  if (line.session?.id !== seen.session) return { claimed: null, holdsPairsWith: [] };
  const limits = new Map<number, PairLimit>([...line.pairs].map(([bot, { sentAtMilliseconds, hold }]) => [bot, pairLimitOf(sentAtMilliseconds, hold, now)]));
  const limitOf = ({ author }: Delivery): PairLimit => (author.kind === "bot" ? limits.get(author.bot) : null) ?? { kind: "free" };
  const situation: Situation = {
    isPaused: line.isPaused,
    bot: line.isBotOn && seen.isReady ? "ready" : "off",
    openDelivery: line.open?.id ?? null,
    held: line.session.held,
    hasTypedText: seen.hasTypedText,
    terminal: seen.terminal,
    status: seen.status,
    failedTurnsInRow: failedTurnsInRow(line),
  };
  const next = nextDelivery(candidatesOf(line), (delivery) => obstacleOf(delivery, situation, limitOf(delivery), now));
  return {
    claimed: next && afterEvent(next, { kind: "claimed", session: seen.session, mark }, now),
    holdsPairsWith: [...limits].filter(([bot, { kind }]) => kind === "held" && line.pairs.get(bot)?.hold?.releasedAtMilliseconds !== null).map(([bot]) => bot),
  };
}
