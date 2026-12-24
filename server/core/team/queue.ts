import type { Choice, Delivery, Line } from "../ports/deliveries.ts";
import type { TeamRules } from "../ports/rooms.ts";
import { afterEvent, isWaitingToTryAgain } from "./delivery.ts";
import { textOfNotice, textOfOff } from "./notices.ts";
import { firstInLine, nextDelivery, type Obstacle, obstacleOf, type Situation } from "./obstacles.ts";
import { type PairLimit, pairLimitOf, pairWindowMilliseconds } from "./pairs.ts";
import { callsOf, refusalOfCallAgain } from "./room-calls.ts";
import { roomTextOf } from "./room-text.ts";

export type Seen = Pick<Situation, "hasTypedText" | "terminal" | "status"> & { readonly session: number; readonly isReady: boolean; readonly wasStopped?: boolean; readonly deliversRooms?: boolean };

export const deliveryRules: TeamRules = {
  cancelledByAuthor: (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "author" }, now),
  botRemoved: (delivery, now) => afterEvent(delivery, { kind: "botRemoved" }, now),
  sendDoubted: (delivery, now) => afterEvent(delivery, { kind: "sendDoubted" }, now),
  waitEnded: (delivery, now) => afterEvent(delivery, { kind: "waitEnded" }, now),
  textOfNotice,
  textOfOff,
  pairWindowMilliseconds,
  rooms: {
    callsOf,
    roomTextOf,
    refusalOfCallAgain,
    closed: (because) => (delivery, now) => afterEvent(delivery, { kind: "roomClosed", because }, now),
  },
};

export function failedTurnsInRow({ lastTurns, wentOnAtMilliseconds }: Line): number {
  const firstOther = lastTurns.findIndex(({ hasFailed, endedAtMilliseconds }) => !hasFailed || endedAtMilliseconds <= (wentOnAtMilliseconds ?? -Infinity));
  return firstOther === -1 ? lastTurns.length : firstOther;
}

function botIn({ isBotOn }: Line, isReady: boolean): Situation["bot"] {
  if (!isBotOn) return "off";
  return isReady ? "ready" : "starting";
}

function candidatesOf({ open, waiting }: Line): readonly Delivery[] {
  if (!open) return waiting;
  return isWaitingToTryAgain(open) ? [open] : [];
}

function limitsOf({ pairs }: Line, now: number): ReadonlyMap<number, PairLimit> {
  return new Map([...pairs].map(([bot, { sentAtMilliseconds, hold }]) => [bot, pairLimitOf(sentAtMilliseconds, hold, now)]));
}

function obstacleIn(line: Line, seen: Omit<Seen, "session">, limits: ReadonlyMap<number, PairLimit>, now: number): (delivery: Delivery) => Obstacle | null {
  const situation: Situation = {
    isPaused: line.isPaused,
    bot: botIn(line, seen.isReady),
    openDelivery: line.open?.id ?? null,
    held: line.session?.held ?? (seen.wasStopped ? "stopped" : null),
    hasTypedText: seen.hasTypedText,
    terminal: seen.terminal,
    status: seen.status,
    failedTurnsInRow: failedTurnsInRow(line),
    deliversRooms: seen.deliversRooms ?? false,
  };
  return (delivery) => obstacleOf(delivery, situation, (delivery.author.kind === "bot" ? limits.get(delivery.author.bot) : null) ?? { kind: "free" }, now);
}

export type WaitReason = Obstacle | { readonly kind: "inLine" };

export function whyEachWaits(line: Line, seen: Omit<Seen, "session">, now: number): (delivery: Delivery) => WaitReason | null {
  const obstacleFor = obstacleIn(line, seen, limitsOf(line, now), now);
  const next = nextDelivery(line.waiting, obstacleFor);
  return (delivery) => (delivery.state === "waiting" ? (obstacleFor(delivery) ?? (delivery.id === next?.id ? null : { kind: "inLine" })) : null);
}

export function whatHolds(line: Line, seen: Omit<Seen, "session">, now: number): (delivery: Delivery) => Obstacle | null {
  const obstacleFor = obstacleIn(line, seen, limitsOf(line, now), now);
  const first = firstInLine(line.waiting, obstacleFor);
  return (delivery) => obstacleFor(delivery) ?? first?.obstacle ?? null;
}

export function chooseDelivery(line: Line, seen: Seen, mark: string, now: number): Choice {
  if (line.session?.id !== seen.session) return { claimed: null, holdsPairsWith: [] };
  const limits = limitsOf(line, now);
  const next = nextDelivery(candidatesOf(line), obstacleIn(line, seen, limits, now));
  return {
    claimed: next && afterEvent(next, { kind: "claimed", session: seen.session, mark }, now),
    holdsPairsWith: [...limits].filter(([bot, { kind }]) => kind === "held" && line.pairs.get(bot)?.hold?.releasedAtMilliseconds !== null).map(([bot]) => bot),
  };
}
