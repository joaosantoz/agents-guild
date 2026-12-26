import type { Choice, Delivery, Line } from "../ports/deliveries.ts";
import type { TeamRules } from "../ports/rooms.ts";
import { mostLaterTexts, textOfLastLater } from "./later-texts.ts";
import { afterEvent, isWaitingToTryAgain } from "./delivery.ts";
import { afterJoinedChange } from "./early-tries.ts";
import { cardsNamedIn, cardsPartOf } from "./cards-text.ts";
import { commandFileOf } from "./command-file.ts";
import { commandPartOf } from "./command-text.ts";
import { textOfArchived, textOfNotice, textOfOff, textOfStartEnd, textOfStop } from "./notices.ts";
import { instructionsPartOf } from "./instructions-file.ts";
import { mostNotes, notesPartOf } from "./notes-text.ts";
import { imagesPartOf } from "./images-text.ts";
import { quotePartOf } from "./quote-text.ts";
import { goOnText, textToSend, withPart } from "./text.ts";
import { firstInLine, nextDelivery, type Obstacle, obstacleOf, type Situation } from "./obstacles.ts";
import { modelHoldOf, type SeenWorks } from "./model-hold.ts";
import { limitOfAll, type PairLimit, pairLimitOf, pairWindowMilliseconds } from "./pairs.ts";
import { callsOf, depthInTurn, isChainKnown, refusalOfCallAgain } from "./room-calls.ts";
import { answerOf, refusedAnswerText } from "./room-answers.ts";
import { roomTextOf } from "./room-text.ts";
import { letGo } from "./let-go.ts";
import { decideCancel } from "./run-start.ts";
import { runRules } from "./runs.ts";
import { longestWait } from "./wait-text.ts";
import { endsLimit, spaceMilliseconds, waitOfLimit } from "./usage-limits.ts";
import { withoutUser } from "./user-calls.ts";
import { type OtherWork, type RoomTurns, turnsIn, type TurnWait } from "./room-turns.ts";

export type Seen = Pick<Situation, "hasTypedText" | "terminal" | "status"> & { readonly session: number; readonly isReady: boolean; readonly wasStopped?: boolean; readonly isConnected?: boolean; readonly awakeSinceMilliseconds?: number; readonly workOf?: (bot: number) => OtherWork } & SeenWorks;

export const deliveryRules: TeamRules = {
  cancelledByAuthor: (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "author" }, now),
  cancelledByUser: (delivery, now) => afterEvent(delivery, { kind: "cancelled", by: "user" }, now),
  startTakenBack: (delivery, now) => afterEvent(delivery, { kind: "startTakenBack" }, now),
  botArchived: (delivery, now) => afterEvent(delivery, { kind: "botArchived" }, now),
  botRemoved: (delivery, now) => afterEvent(delivery, { kind: "botRemoved" }, now),
  sendDoubted: (delivery, now) => afterEvent(delivery, { kind: "sendDoubted" }, now),
  waitEnded: (delivery, now) => afterEvent(delivery, { kind: "waitEnded" }, now),
  notNeeded: (delivery, now) => afterEvent(delivery, { kind: "notNeeded" }, now),
  pullRequestChanged: (delivery, now) => afterEvent(delivery, { kind: "pullRequestChanged" }, now),
  textOfNotice,
  textOfArchived,
  textOfOff,
  textOfStop,
  textOfStartEnd: (end, folder) => textOfStartEnd(end, commandFileOf(folder)),
  textToSend,
  quotePartOf,
  imagesPartOf,
  textToGoOn: (mark) => textToSend(goOnText, { mark, from: "app" }),
  notes: { mostRead: mostNotes, partOf: (notes, total, folder) => notesPartOf(notes, total, commandFileOf(folder)) },
  cards: { namedIn: cardsNamedIn, partOf: cardsPartOf },
  instructionsPartOf,
  commandPartOf,
  withPart,
  pairWindowMilliseconds,
  longestWaitMilliseconds: longestWait,
  goOnSpaceMilliseconds: spaceMilliseconds,
  endsLimit,
  limitEnded: (delivery, now) => afterEvent(delivery, { kind: "limitEnded" }, now),
  early: { afterJoined: afterJoinedChange },
  user: withoutUser,
  runs: { ...runRules, letGo, goBack: decideCancel },
  later: { most: mostLaterTexts, textOfLast: textOfLastLater },
  rooms: {
    callsOf,
    depthInTurn,
    isChainKnown,
    roomTextOf,
    refusalOfCallAgain,
    answerOf,
    refusedAnswerText,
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

function turnsOfRooms(line: Line, { isConnected = true, workOf = () => null }: Omit<Seen, "session">, now: number): readonly RoomTurns[] {
  const clock = { countingSinceMilliseconds: line.countingSinceMilliseconds ?? now, isPaused: line.isPaused, isConnected, workOf };
  return line.rooms.map((room) => turnsIn(room, clock, now));
}

function pairLimitIn({ rooms }: Line, limits: ReadonlyMap<number, PairLimit>, delivery: Delivery): PairLimit {
  const calls = rooms.flatMap(({ called }) => called).find((one) => one.delivery === delivery.id)?.calls ?? [];
  const authors = calls.length ? calls.map(({ author }) => author) : [delivery.author];
  return limitOfAll(authors.map((author) => (author.kind === "bot" ? limits.get(author.bot) : null) ?? { kind: "free" }));
}

function obstacleIn(line: Line, seen: Omit<Seen, "session">, limits: ReadonlyMap<number, PairLimit>, now: number): (delivery: Delivery) => Obstacle | null {
  const situation: Situation = {
    isPaused: line.isPaused,
    bot: botIn(line, seen.isReady),
    // A message that was sent into a turn holds all the others, but not the next try of that turn.
    openDelivery: line.open?.id ?? line.waiting.find(({ early }) => early)?.early?.joined ?? null,
    held: line.session?.held ?? (seen.wasStopped ? "stopped" : null),
    hasTypedText: seen.hasTypedText,
    terminal: seen.terminal,
    status: seen.status,
    failedTurnsInRow: failedTurnsInRow(line),
    modelHold: modelHoldOf(line, seen, now),
  };
  const waits = new Map<number, TurnWait>(turnsOfRooms(line, seen, now).flatMap((turns) => [...turns.waits]));
  return (delivery) => obstacleOf(delivery, situation, pairLimitIn(line, limits, delivery), now, waits.get(delivery.id) ?? null, waitOfLimit(delivery, line, seen.awakeSinceMilliseconds ?? -Infinity, now));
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

const lookAtHoldEvery = 1000;

// A change can also end without a word to the queue, such as when a bot loses its permission, so a held queue looks each second.
function nextLookOf(obstacle: Obstacle | null, now: number): readonly number[] {
  if (obstacle?.kind === "modelChange") return [Math.min(obstacle.untilMilliseconds ?? Infinity, now + lookAtHoldEvery)];
  return obstacle?.kind === "limit" ? [obstacle.nextAtMilliseconds] : [];
}

export function nextLookOfHeld(line: Line, seen: Seen, now: number): readonly number[] {
  const obstacleFor = obstacleIn(line, seen, limitsOf(line, now), now);
  return candidatesOf(line).map(obstacleFor).flatMap((obstacle) => nextLookOf(obstacle, now));
}

export function chooseDelivery(line: Line, seen: Seen, mark: string, now: number): Choice {
  if (line.session?.id !== seen.session) return { claimed: null, holdsPairsWith: [], passes: [], startsCount: false };
  const limits = limitsOf(line, now);
  const next = nextDelivery(candidatesOf(line), obstacleIn(line, seen, limits, now));
  return {
    claimed: next && afterEvent(next, { kind: "claimed", session: seen.session, mark }, now),
    holdsPairsWith: [...limits].filter(([bot, { kind }]) => kind === "held" && line.pairs.get(bot)?.hold?.releasedAtMilliseconds !== null).map(([bot]) => bot),
    passes: turnsOfRooms(line, seen, now).flatMap(({ passes }) => passes),
    startsCount: !line.isPaused && line.rooms.length > 0 && line.countingSinceMilliseconds === null,
  };
}
