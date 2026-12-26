import type { Delivery, EarlyStep, Line, ReasonKind } from "../ports/deliveries.ts";
import type { EarlyReading, EarlyTry } from "../ports/early-tries.ts";
import type { SendReport } from "../ports/terminals.ts";
import { proofMilliseconds, refusedMilliseconds } from "./delivery-times.ts";

type Early = Delivery & { readonly early: EarlyTry };

// Something other than its turn ended the joined delivery, so its reason would be false for a message that the agent has.
const notOfTurn: readonly ReasonKind[] = ["gaveUp", "botRemoved"];

const isEarly = (delivery: Delivery): delivery is Early => delivery.early !== undefined;

function sent({ early, ...delivery }: Early): Delivery {
  const { mark, session, sendingAtMilliseconds, enteredAtMilliseconds } = early;
  return { ...delivery, session, marks: [{ text: mark, kind: "message", sendingAtMilliseconds, arrivedAtMilliseconds: enteredAtMilliseconds }], arrivedAtMilliseconds: enteredAtMilliseconds };
}

function backInLine({ early: _early, ...delivery }: Early): Delivery {
  return delivery;
}

function endedWith(delivery: Early, joined: Delivery, now: number): EarlyStep {
  const isOfTurn = joined.state !== "cancelled" && !(joined.reason && notOfTurn.includes(joined.reason.kind));
  const end = isOfTurn ? { state: joined.state, reason: joined.reason } : { state: "interrupted" as const, reason: { kind: "receivedInTurn" as const, detail: null } };
  return { delivery: { ...sent(delivery), ...end, endedAtMilliseconds: now }, outcome: "entered" };
}

// Without the conversation that has the message, the next try of the turn goes to an agent that never saw it.
export function afterJoinedChange(delivery: Delivery, joined: Delivery, isInConversation: boolean, now: number): EarlyStep | null {
  if (!isEarly(delivery) || delivery.early.enteredAtMilliseconds === null) return null;
  if (joined.endedAtMilliseconds !== null) return endedWith(delivery, joined, now);
  return joined.state === "sending" && !isInConversation ? { delivery: backInLine(delivery), outcome: "other conversation" } : null;
}

// The oldest message of the user that waits, and the turn that it may enter. Never the turn of a room, whose answer goes to the others. The one who sends still looks at the terminal.
export function chooseEarly({ isPaused, isBotOn, session, open, waiting }: Line, now: number): { readonly delivery: Delivery; readonly joined: Delivery } | null {
  const [first, ...others] = waiting.filter(({ author }) => author.kind === "user").toSorted((one, other) => one.id - other.id);
  if (isPaused || !isBotOn || !session || session.held || !first || first.room !== null || [first, ...others].some(isEarly)) return null;
  if (open?.state !== "arrived" || open.session !== session.id || open.room !== null || open.retries.nextAtMilliseconds !== null || now < (first.retries.nextAtMilliseconds ?? 0)) return null;
  return { delivery: first, joined: open };
}

export function afterEarlySend(delivery: Delivery, mark: string, report: SendReport, now: number): EarlyStep | null {
  if (!isEarly(delivery) || delivery.early.mark !== mark || delivery.early.enteredAtMilliseconds !== null || report.kind !== "refused") return null;
  return { delivery: { ...backInLine(delivery), reason: { kind: report.reason, detail: null }, retries: { ...delivery.retries, nextAtMilliseconds: now + refusedMilliseconds } }, outcome: "refused" };
}

// One reading of the conversation says how the turn of `joined` ended and where this message is.
export function afterEarlyReading(delivery: Delivery, joined: Delivery, { place, terminal }: EarlyReading, now: number): EarlyStep | null {
  if (!isEarly(delivery)) return null;
  const { early } = delivery;
  const isKnown = early.enteredAtMilliseconds !== null;
  if (isKnown || place.kind === "enteredTurn") {
    const entered = { ...delivery, early: { ...early, enteredAtMilliseconds: early.enteredAtMilliseconds ?? now } };
    if (joined.endedAtMilliseconds !== null) return endedWith(entered, joined, now);
    return isKnown ? null : { delivery: entered, outcome: null };
  }
  // An agent that ended never gives what was still in its line to the model, also when its conversation opens again. In a changed conversation, nobody knows if the line went along.
  if (place.kind === "waitsInAgent" && terminal.kind === "ended" && early.isInConversation) return { delivery: backInLine(delivery), outcome: "never entered" };
  // A session has one open delivery at most.
  if (joined.endedAtMilliseconds === null && joined.session === early.session) return null;
  if (place.kind === "beganTurn") {
    const { marks, ...arrived } = sent(delivery);
    return { delivery: { ...arrived, state: "arrived", reason: null, marks: marks.map((mark) => ({ ...mark, arrivedAtMilliseconds: now })), arrivedAtMilliseconds: now }, outcome: "began a turn" };
  }
  const hasEnded = terminal.kind === "ended";
  if (place.kind === "waitsInAgent" && !hasEnded && terminal.kind !== "idle") return null;
  const quietSince = Math.max(joined.endedAtMilliseconds ?? 0, early.sendingAtMilliseconds, place.kind === "waitsInAgent" && terminal.kind === "idle" ? terminal.sinceMilliseconds : 0);
  if (!hasEnded && now - quietSince < proofMilliseconds) return null;
  return { delivery: { ...sent(delivery), state: "unconfirmed", reason: { kind: hasEnded ? "terminalEnded" : "noProof", detail: null } }, outcome: "not known" };
}

export function earlyOfRemovedBot(delivery: Delivery, now: number): Delivery | null {
  if (!isEarly(delivery)) return null;
  const isKnown = delivery.early.enteredAtMilliseconds !== null;
  return { ...sent(delivery), state: isKnown ? "interrupted" : "cancelled", reason: { kind: isKnown ? "receivedInTurn" : "botRemovedInDoubt", detail: null }, endedAtMilliseconds: now };
}
