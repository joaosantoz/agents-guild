import type { SendReport } from "../ports/terminals.ts";
import { type Notice, noticeOf } from "./notices.ts";
import { afterFailure, noRetries, type Retries } from "./retries.ts";
import type { Turn } from "./turn.ts";

const proofMilliseconds = 20_000;
const refusedMilliseconds = 5000;

export type DeliveryState = "waiting" | "sending" | "arrived" | "unconfirmed" | "finished" | "failed" | "interrupted" | "cancelled";

export type Author = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number };

export type Mark = {
  readonly text: string;
  readonly kind: "message" | "goOn";
  readonly sendingAtMilliseconds: number;
  readonly arrivedAtMilliseconds: number | null;
};

export type Reason = {
  readonly kind:
    | Extract<SendReport, { readonly kind: "refused" }>["reason"]
    | "noProof" | "markGone" | "terminalEnded" | "stopped" | "withoutEnd" | "modelError" | "tooManyFailures" | "tooLongInDoubt"
    | "cancelledByUser" | "cancelledByAuthor" | "sentAgain" | "gaveUp" | "botRemoved" | "botRemovedInDoubt";
  readonly detail: string | null;
};

export type Delivery = {
  readonly id: number;
  readonly author: Author;
  readonly state: DeliveryState;
  readonly session: number | null;
  readonly marks: readonly Mark[];
  readonly reason: Reason | null;
  readonly arrivedAtMilliseconds: number | null;
  readonly endedAtMilliseconds: number | null;
  readonly retries: Retries;
};

export type DeliveryEvent =
  | { readonly kind: "claimed"; readonly session: number; readonly mark: string }
  | { readonly kind: "sendAnswered"; readonly mark: string; readonly report: SendReport }
  | { readonly kind: "markFound"; readonly mark: string }
  | { readonly kind: "markMissing"; readonly mark: string }
  | { readonly kind: "turnRead"; readonly mark: string; readonly turn: Turn }
  | { readonly kind: "terminalEnded"; readonly mark: string; readonly turn: Turn }
  | { readonly kind: "cancelled"; readonly by: "user" | "author" }
  | { readonly kind: "sentAgain" | "triedNow" | "gaveUp" | "botRemoved" };

export type Change = {
  readonly delivery: Delivery;
  readonly holds: "stopped" | "unconfirmed message" | null;
  readonly sendsAgain: boolean;
  readonly arrivedLate: boolean;
  readonly notice: Notice | null;
};

type Step = Pick<Change, "delivery"> & Partial<Pick<Change, "holds" | "sendsAgain" | "arrivedLate">>;
type EventOf<Kind extends DeliveryEvent["kind"]> = Extract<DeliveryEvent, { readonly kind: Kind }>;
type Rules = { readonly [Kind in DeliveryEvent["kind"]]: (delivery: Delivery, event: EventOf<Kind>, now: number) => Step | null };

const because = (kind: Reason["kind"], detail: string | null = null): Reason => ({ kind, detail });
const isPresent = ({ marks }: Delivery, mark: string): boolean => marks.at(-1)?.text === mark;
const withoutNext = (retries: Retries): Retries => ({ ...retries, nextAtMilliseconds: null });

export function isWaitingToTryAgain({ state, retries }: Delivery): boolean {
  return state === "arrived" && retries.nextAtMilliseconds !== null;
}

function ended(delivery: Delivery, state: "finished" | "failed" | "interrupted" | "cancelled", reason: Reason | null, now: number): Delivery {
  return { ...delivery, state, reason, endedAtMilliseconds: now, retries: withoutNext(delivery.retries) };
}

function doubted(delivery: Delivery, reason: Reason): Delivery {
  return { ...delivery, state: "unconfirmed", reason, retries: withoutNext(delivery.retries) };
}

function arrived(delivery: Delivery, now: number): Delivery {
  const marks = delivery.marks.map((mark, index) => (index === delivery.marks.length - 1 ? { ...mark, arrivedAtMilliseconds: now } : mark));
  return { ...delivery, state: "arrived", reason: null, marks, arrivedAtMilliseconds: delivery.arrivedAtMilliseconds ?? now };
}

function refused(delivery: Delivery, reason: Reason, now: number): Delivery {
  const isFirstSend = delivery.marks.length === 1;
  const retries = { ...delivery.retries, nextAtMilliseconds: now + refusedMilliseconds };
  return { ...delivery, state: isFirstSend ? "waiting" : "arrived", session: isFirstSend ? null : delivery.session, marks: delivery.marks.slice(0, -1), reason, retries };
}

function failed(delivery: Delivery, { reason, isTemporary }: Extract<Turn, { readonly kind: "failed" }>, now: number): Delivery {
  const { end, retries } = afterFailure(delivery.retries, isTemporary, now);
  const next = { ...delivery, retries };
  return end ? ended(next, "failed", because(end, reason), now) : { ...next, reason: because("modelError", reason) };
}

const rules: Rules = {
  claimed: (delivery, { session, mark }, now) => {
    const { state, marks, retries } = delivery;
    const isTry = isWaitingToTryAgain(delivery);
    if ((state !== "waiting" && !isTry) || now < (retries.nextAtMilliseconds ?? 0) || (isTry && session !== delivery.session)) return null;
    const next: Mark = { text: mark, kind: isTry ? "goOn" : "message", sendingAtMilliseconds: now, arrivedAtMilliseconds: null };
    return { delivery: { ...delivery, state: "sending", session, marks: [...marks, next], reason: null, retries: withoutNext(retries) } };
  },
  sendAnswered: (delivery, { mark, report }, now) => {
    if (delivery.state !== "sending" || !isPresent(delivery, mark) || report.kind !== "refused") return null;
    return { delivery: refused(delivery, because(report.reason), now) };
  },
  markFound: (delivery, { mark }, now) => {
    if ((delivery.state === "sending" || delivery.state === "unconfirmed") && isPresent(delivery, mark)) return { delivery: arrived(delivery, now) };
    if (delivery.state !== "cancelled" || !delivery.marks.some(({ text, arrivedAtMilliseconds }) => text === mark && arrivedAtMilliseconds === null)) return null;
    return { delivery: { ...delivery, marks: delivery.marks.map((known) => (known.text === mark ? { ...known, arrivedAtMilliseconds: now } : known)) }, arrivedLate: true };
  },
  markMissing: (delivery, { mark }, now) => {
    if (!isPresent(delivery, mark)) return null;
    if (delivery.state === "arrived") return { delivery: doubted(delivery, because("markGone")) };
    const waitedFor = now - (delivery.marks.at(-1)?.sendingAtMilliseconds ?? now);
    return delivery.state === "sending" && waitedFor >= proofMilliseconds ? { delivery: doubted(delivery, because("noProof")) } : null;
  },
  turnRead: (delivery, { mark, turn }, now) => {
    if (delivery.state !== "arrived" || !isPresent(delivery, mark) || turn.kind === "absent") return null;
    if (turn.kind === "finished") return { delivery: ended(delivery, "finished", null, now) };
    if (turn.kind === "failed") return isWaitingToTryAgain(delivery) ? null : { delivery: failed(delivery, turn, now) };
    return { delivery: ended(delivery, "interrupted", because(turn.kind === "stopped" ? "stopped" : "withoutEnd"), now), holds: "stopped" };
  },
  terminalEnded: (delivery, { mark, turn }, now) => {
    if (!isPresent(delivery, mark)) return null;
    if (turn.kind === "absent" && (delivery.state === "sending" || delivery.state === "arrived")) return { delivery: doubted(delivery, because(delivery.state === "sending" ? "terminalEnded" : "markGone")) };
    if (delivery.state === "sending" || (delivery.state === "unconfirmed" && turn.kind !== "absent")) return { delivery: arrived(delivery, now) };
    if (delivery.state !== "arrived") return null;
    if (turn.kind === "finished") return { delivery: ended(delivery, "finished", null, now) };
    return { delivery: turn.kind === "failed" ? ended(delivery, "failed", because("terminalEnded", turn.reason), now) : ended(delivery, "interrupted", because("terminalEnded"), now) };
  },
  cancelled: (delivery, { by }, now) => {
    if (delivery.state === "waiting") return { delivery: ended(delivery, "cancelled", because(by === "user" ? "cancelledByUser" : "cancelledByAuthor"), now) };
    if (delivery.state !== "unconfirmed" || by !== "user") return null;
    return { delivery: ended(delivery, "cancelled", because("cancelledByUser"), now), holds: "unconfirmed message" };
  },
  sentAgain: (delivery, _event, now) => {
    if (delivery.state !== "unconfirmed") return null;
    return { delivery: ended(delivery, "cancelled", because("sentAgain"), now), holds: "unconfirmed message", sendsAgain: true };
  },
  triedNow: (delivery, _event, now) => (isWaitingToTryAgain(delivery) ? { delivery: { ...delivery, retries: { ...delivery.retries, nextAtMilliseconds: now } } } : null),
  gaveUp: (delivery, _event, now) => (isWaitingToTryAgain(delivery) ? { delivery: ended(delivery, "failed", because("gaveUp", delivery.reason?.detail), now) } : null),
  botRemoved: (delivery, _event, now) => {
    if (delivery.state === "waiting") return { delivery: ended(delivery, "cancelled", because("botRemoved"), now) };
    if (delivery.state === "unconfirmed") return { delivery: ended(delivery, "cancelled", because("botRemovedInDoubt"), now) };
    return delivery.state === "arrived" ? { delivery: ended(delivery, "interrupted", because("botRemoved"), now) } : null;
  },
};

export function newDelivery(id: number, author: Author): Delivery {
  return { id, author, state: "waiting", session: null, marks: [], reason: null, arrivedAtMilliseconds: null, endedAtMilliseconds: null, retries: noRetries };
}

export function afterEvent<Kind extends DeliveryEvent["kind"]>(delivery: Delivery, event: EventOf<Kind> & { readonly kind: Kind }, now: number): Change | null {
  const step = rules[event.kind](delivery, event, now);
  if (!step) return null;
  const { holds = null, sendsAgain = false, arrivedLate = false } = step;
  return { delivery: step.delivery, holds, sendsAgain, arrivedLate, notice: noticeOf(delivery, step.delivery, arrivedLate) };
}
