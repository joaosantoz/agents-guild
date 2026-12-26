import type { RoomClosing } from "../ports/rooms.ts";
import { type Author, type Change, type Delivery, isTryAskedFor, isWaitingAtLimit, type Mark, type Reason, type Retries, type SavedLimit } from "../ports/deliveries.ts";
import type { SendReport } from "../ports/terminals.ts";
import { proofMilliseconds, refusedMilliseconds } from "./delivery-times.ts";
import { earlyOfRemovedBot } from "./early-tries.ts";
import { noticeOf } from "./notices.ts";
import { afterFailure, noRetries } from "./retries.ts";
import type { Turn } from "./turn.ts";

export type DeliveryEvent =
  | { readonly kind: "claimed"; readonly session: number; readonly mark: string }
  | { readonly kind: "sendAnswered"; readonly mark: string; readonly report: SendReport | { readonly kind: "refused"; readonly reason: "imageNotCopied" } }
  | { readonly kind: "markFound"; readonly mark: string }
  | { readonly kind: "markMissing"; readonly mark: string }
  | { readonly kind: "turnRead"; readonly mark: string; readonly turn: Turn; readonly isStoppedOnPage?: boolean }
  | { readonly kind: "terminalEnded"; readonly mark: string; readonly turn: Turn; readonly isStoppedOnPage?: boolean }
  | { readonly kind: "cancelled"; readonly by: "user" | "author" }
  | { readonly kind: "sendDoubted" }
  | { readonly kind: "sentAgain"; readonly isKnown: boolean }
  | { readonly kind: "triedNow" }
  | { readonly kind: "startTakenBack" }
  | { readonly kind: "gaveUp" }
  | { readonly kind: "roomClosed"; readonly because: RoomClosing }
  | { readonly kind: "waitEnded" }
  | { readonly kind: "notNeeded" }
  | { readonly kind: "pullRequestChanged" }
  | { readonly kind: "limitEnded" }
  | { readonly kind: "moved"; readonly session: number }
  | { readonly kind: "questionClosing"; readonly session: number }
  | { readonly kind: "questionLeft" }
  | { readonly kind: "botArchived" }
  | { readonly kind: "botRemoved" };

type Step = Pick<Change, "delivery"> & Partial<Pick<Change, "holds" | "sendsAgain" | "triesAgain" | "arrivedLate">>;
type EventOf<Kind extends DeliveryEvent["kind"]> = Extract<DeliveryEvent, { readonly kind: Kind }>;
type Rules = { readonly [Kind in DeliveryEvent["kind"]]: (delivery: Delivery, event: EventOf<Kind>, now: number) => Step | null };

const because = (kind: Reason["kind"], detail: string | null = null): Reason => ({ kind, detail });
const isPresent = ({ marks }: Delivery, mark: string): boolean => marks.at(-1)?.text === mark;
const withoutNext = (retries: Retries): Retries => ({ ...retries, nextAtMilliseconds: null });

export function isWaitingToTryAgain({ state, retries }: Delivery): boolean {
  return state === "arrived" && retries.nextAtMilliseconds !== null;
}

function ended(delivery: Delivery, state: "finished" | "failed" | "interrupted" | "cancelled", reason: Reason | null, now: number): Delivery {
  return { ...delivery, state, reason, endedAtMilliseconds: now, retries: withoutNext(delivery.retries), limit: state === "finished" ? null : delivery.limit };
}

function doubted(delivery: Delivery, reason: Reason): Delivery {
  return { ...delivery, state: "unconfirmed", reason, retries: withoutNext(delivery.retries) };
}

function arrived(delivery: Delivery, now: number): Delivery {
  const marks = delivery.marks.map((mark, index) => (index === delivery.marks.length - 1 ? { ...mark, arrivedAtMilliseconds: now } : mark));
  return { ...delivery, state: "arrived", reason: null, marks, arrivedAtMilliseconds: delivery.arrivedAtMilliseconds ?? now };
}

// Before the hour, only a click sends, and it stays asked for. After it, the try takes its turn again.
function limitAfterRefusedSend({ limit }: Delivery, now: number): SavedLimit | null {
  return limit && { ...limit, next: limit.untilMilliseconds !== null && now < limit.untilMilliseconds ? "now" : "hour" };
}

function refused(delivery: Delivery, reason: Reason, now: number): Delivery {
  const isFirstSend = delivery.marks.length === 1;
  const retries = { ...delivery.retries, nextAtMilliseconds: now + refusedMilliseconds };
  return { ...delivery, state: isFirstSend ? "waiting" : "arrived", session: isFirstSend ? null : delivery.session, marks: delivery.marks.slice(0, -1), reason, retries, limit: limitAfterRefusedSend(delivery, now) };
}

type FailedTurn = Extract<Turn, { readonly kind: "failed" }>;

function limitAfter({ limit: before }: Delivery, { limit, atMilliseconds }: FailedTurn, now: number): SavedLimit | null {
  if (!limit) return null;
  const refusedAtMilliseconds = atMilliseconds ?? now;
  return { ...limit, sinceMilliseconds: before?.sinceMilliseconds ?? refusedAtMilliseconds, refusedAtMilliseconds, next: "hour", question: null };
}

function failed(delivery: Delivery, turn: FailedTurn, now: number): Delivery {
  const { reason, isTemporary } = turn;
  const limit = limitAfter(delivery, turn, now);
  // A limit with an hour isn't a try that failed: the app knows when the next one works.
  if (limit && limit.untilMilliseconds !== null) return { ...delivery, limit, retries: { ...delivery.retries, nextAtMilliseconds: limit.untilMilliseconds }, reason: because("modelError", reason) };
  const { end, retries } = afterFailure(delivery.retries, limit ? true : isTemporary, now);
  const next = { ...delivery, retries, limit };
  return end ? ended(next, "failed", because(end, reason), now) : { ...next, reason: because("modelError", reason) };
}

// The agent went on by itself and failed again, so what is saved is old.
const isNewer = ({ limit }: Delivery, { atMilliseconds }: FailedTurn): boolean => limit !== null && atMilliseconds !== undefined && atMilliseconds > limit.refusedAtMilliseconds;

const triedNow = ({ retries, limit }: Delivery, now: number): Pick<Delivery, "retries" | "limit"> => ({ retries: { ...retries, nextAtMilliseconds: now }, limit: limit && { ...limit, next: "now" } });

// The mark in doubt stays, without its arrival, so it is looked for until the try goes out.
function askedAgain(delivery: Delivery, now: number): Delivery {
  const marks = delivery.marks.map((mark, index) => (index === delivery.marks.length - 1 ? { ...mark, arrivedAtMilliseconds: null } : mark));
  return { ...delivery, ...triedNow(delivery, now), state: "arrived", marks };
}

const rules: Rules = {
  claimed: (delivery, { session, mark }, now) => {
    const { state, marks, retries } = delivery;
    const isTry = isWaitingToTryAgain(delivery);
    if ((state !== "waiting" && !isTry) || now < (retries.nextAtMilliseconds ?? 0) || (isTry && session !== delivery.session)) return null;
    const next: Mark = { text: mark, kind: isTry ? "goOn" : "message", sendingAtMilliseconds: now, arrivedAtMilliseconds: null };
    return { delivery: { ...delivery, state: "sending", session, marks: [...marks, next], reason: null, retries: withoutNext(retries), limit: delivery.limit && { ...delivery.limit, next: "now" } } };
  },
  sendAnswered: (delivery, { mark, report }, now) => {
    if (delivery.state !== "sending" || !isPresent(delivery, mark) || report.kind !== "refused") return null;
    return { delivery: refused(delivery, because(report.reason), now) };
  },
  markFound: (delivery, { mark }, now) => {
    if ((delivery.state === "sending" || delivery.state === "unconfirmed") && isPresent(delivery, mark)) return { delivery: arrived(delivery, now) };
    if (isTryAskedFor(delivery) && isPresent(delivery, mark)) return { delivery: arrived({ ...delivery, retries: withoutNext(delivery.retries) }, now) };
    if (delivery.state !== "cancelled" || !delivery.marks.some(({ text, arrivedAtMilliseconds }) => text === mark && arrivedAtMilliseconds === null)) return null;
    return { delivery: { ...delivery, marks: delivery.marks.map((known) => (known.text === mark ? { ...known, arrivedAtMilliseconds: now } : known)) }, arrivedLate: true };
  },
  markMissing: (delivery, { mark }, now) => {
    if (!isPresent(delivery, mark) || isTryAskedFor(delivery)) return null;
    if (delivery.state === "arrived") return { delivery: doubted(delivery, because("markGone")) };
    const waitedFor = now - (delivery.marks.at(-1)?.sendingAtMilliseconds ?? now);
    return delivery.state === "sending" && waitedFor >= proofMilliseconds ? { delivery: doubted(delivery, because("noProof")) } : null;
  },
  turnRead: (delivery, { mark, turn, isStoppedOnPage = false }, now) => {
    if (delivery.state !== "arrived" || !isPresent(delivery, mark) || turn.kind === "absent") return null;
    if (turn.kind === "finished") return { delivery: ended(delivery, "finished", null, now) };
    if (turn.kind === "failed") return isWaitingToTryAgain(delivery) && !isNewer(delivery, turn) ? null : { delivery: failed(delivery, turn, now) };
    const reason = turn.kind === "stopped" ? "stopped" : "withoutEnd";
    return { delivery: ended(delivery, "interrupted", because(isStoppedOnPage ? "stoppedByUser" : reason), now), holds: "stopped" };
  },
  terminalEnded: (delivery, { mark, turn, isStoppedOnPage = false }, now) => {
    if (!isPresent(delivery, mark)) return null;
    if (turn.kind === "absent" && (delivery.state === "sending" || delivery.state === "arrived")) return { delivery: doubted(delivery, because(delivery.state === "sending" ? "terminalEnded" : "markGone")) };
    if (delivery.state === "sending" || (delivery.state === "unconfirmed" && turn.kind !== "absent")) return { delivery: arrived(delivery, now) };
    if (delivery.state !== "arrived") return null;
    if (turn.kind === "finished") return { delivery: ended(delivery, "finished", null, now) };
    return { delivery: turn.kind === "failed" ? ended(delivery, "failed", because("terminalEnded", turn.reason), now) : ended(delivery, "interrupted", because(isStoppedOnPage ? "stoppedByUser" : "terminalEnded"), now) };
  },
  sendDoubted: (delivery) => (delivery.state === "sending" ? { delivery: doubted(delivery, because("noProof")) } : null),
  cancelled: (delivery, { by }, now) => {
    if (delivery.state === "waiting") return { delivery: ended(delivery, "cancelled", because(by === "user" ? "cancelledByUser" : "cancelledByAuthor"), now) };
    if (delivery.state !== "unconfirmed" || by !== "user") return null;
    return { delivery: ended(delivery, "cancelled", because("cancelledByUser"), now), holds: "unconfirmed message" };
  },
  sentAgain: (delivery, { isKnown }, now) => {
    if (delivery.state !== "unconfirmed") return null;
    if (isKnown) return { delivery: askedAgain(delivery, now), holds: "unconfirmed message", triesAgain: true };
    return { delivery: ended(delivery, "cancelled", because("sentAgain"), now), holds: "unconfirmed message", sendsAgain: true };
  },
  triedNow: (delivery, _event, now) => (isWaitingToTryAgain(delivery) || delivery.state === "waiting" ? { delivery: { ...delivery, ...triedNow(delivery, now), reason: delivery.state === "waiting" ? null : delivery.reason } } : null),
  gaveUp: (delivery, _event, now) => (isWaitingToTryAgain(delivery) ? { delivery: ended(delivery, "failed", because("gaveUp", delivery.reason?.detail), now) } : null),
  roomClosed: (delivery, { because: kind }, now) => (delivery.state === "waiting" ? { delivery: ended(delivery, "cancelled", because(kind), now) } : null),
  startTakenBack: (delivery, _event, now) => (delivery.state === "waiting" ? { delivery: ended(delivery, "cancelled", because("startTakenBack"), now) } : null),
  waitEnded: (delivery, _event, now) => (delivery.state === "waiting" ? { delivery: ended(delivery, "cancelled", because("waitEnded"), now) } : null),
  notNeeded: (delivery, _event, now) => (delivery.state === "waiting" ? { delivery: ended(delivery, "cancelled", because("notNeeded"), now) } : null),
  pullRequestChanged: (delivery, _event, now) => (delivery.state === "waiting" ? { delivery: ended(delivery, "cancelled", because("pullRequestChanged"), now) } : null),
  limitEnded: (delivery, _event, now) => {
    const { limit, retries } = delivery;
    if (!isWaitingToTryAgain(delivery) || limit?.of !== "account" || limit.next !== "hour") return null;
    return { delivery: { ...delivery, retries: { ...retries, nextAtMilliseconds: now }, limit: { ...limit, next: "ended" } } };
  },
  // The bot opened again in the same conversation, so its turn goes on there.
  moved: (delivery, { session }) => ((isWaitingAtLimit(delivery) || isTryAskedFor(delivery)) && session !== delivery.session ? { delivery: { ...delivery, session } } : null),
  questionClosing: (delivery, { session }) => {
    const { limit } = delivery;
    if (!limit || limit.question || !isWaitingAtLimit(delivery) || session !== delivery.session) return null;
    return { delivery: { ...delivery, limit: { ...limit, question: { session, state: "closing" } } } };
  },
  questionLeft: (delivery) => {
    const { limit } = delivery;
    return limit?.question?.state === "closing" ? { delivery: { ...delivery, limit: { ...limit, question: { ...limit.question, state: "left" } } } } : null;
  },
  botArchived: (delivery, _event, now) => {
    if (delivery.state === "waiting") return { delivery: ended(delivery, "cancelled", because("botArchived"), now) };
    return isWaitingToTryAgain(delivery) ? { delivery: ended(delivery, "failed", because("botArchived", delivery.reason?.detail), now) } : null;
  },
  botRemoved: (delivery, _event, now) => {
    if (delivery.state === "waiting") return { delivery: ended(delivery, "cancelled", because("botRemoved"), now) };
    if (delivery.state === "unconfirmed") return { delivery: ended(delivery, "cancelled", because("botRemovedInDoubt"), now) };
    return delivery.state === "arrived" ? { delivery: ended(delivery, "interrupted", because("botRemoved"), now) } : null;
  },
};

export function newDelivery(id: number, author: Author): Delivery {
  return { id, room: null, author, state: "waiting", session: null, marks: [], reason: null, arrivedAtMilliseconds: null, endedAtMilliseconds: null, retries: noRetries, limit: null };
}

export function afterEvent<Kind extends DeliveryEvent["kind"]>(delivery: Delivery, event: EventOf<Kind> & { readonly kind: Kind }, now: number): Change | null {
  // The agent may have it, so nothing else takes it from the queue.
  const ofEarly = event.kind === "botRemoved" ? earlyOfRemovedBot(delivery, now) : null;
  const step = delivery.early ? ofEarly && { delivery: ofEarly } : rules[event.kind](delivery, event, now);
  if (!step) return null;
  const { holds = null, sendsAgain = false, triesAgain = false, arrivedLate = false } = step;
  const answer = step.delivery.state === "finished" && "turn" in event && event.turn.kind === "finished" ? event.turn.answer : "";
  const works = answer && "turn" in event && event.turn.kind === "finished" ? (event.turn.works ?? []) : [];
  return { delivery: step.delivery, answer: answer || null, ...(works.length ? { works } : {}), holds, sendsAgain, ...(triesAgain && { triesAgain }), arrivedLate, notice: noticeOf(delivery, step.delivery, arrivedLate) };
}
