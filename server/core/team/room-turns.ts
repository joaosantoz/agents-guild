import type { TurnCall, TurnMessage } from "../ports/room-turns.ts";

export const turnMilliseconds = 2 * 60_000;

export type PassedBecause = "botOff" | "botHeld" | "inAnotherTurn" | "noAnswer";

type Standing =
  | { readonly kind: "answering"; readonly untilMilliseconds: number | null }
  | { readonly kind: "next"; readonly untilMilliseconds: number }
  | { readonly kind: "waits"; readonly for: number | null; readonly untilMilliseconds: number | null }
  | { readonly kind: "passed"; readonly because: PassedBecause };

export type RoomTurn = { readonly bot: number; readonly message: number } & Standing;

type Blocker = { readonly bot: number; readonly untilMilliseconds: number | null };
type Place = { readonly since: number | null; readonly blocker: Blocker | null };
type Step = { readonly standing: Standing | null; readonly place: Place };

const isAnswering = ({ state }: TurnCall): boolean => state === "sending" || state === "arrived";
const isOpen = (call: TurnCall): boolean => isAnswering(call) || call.state === "waiting" || call.state === "unconfirmed";

function passedAtOnce({ state, isBotOn, isBotHeld, isInAnotherTurn }: TurnCall): PassedBecause | null {
  if (!isBotOn) return "botOff";
  if (isBotHeld || state === "unconfirmed") return "botHeld";
  return isInAnotherTurn ? "inAnotherTurn" : null;
}

function afterEnd({ endedAtMilliseconds }: TurnCall, place: Place): Place {
  if (place.since === null || endedAtMilliseconds === null) return place;
  return { ...place, since: Math.min(Math.max(place.since, endedAtMilliseconds), place.since + turnMilliseconds) };
}

function stepOf(call: TurnCall, place: Place, now: number): Step {
  if (!isOpen(call)) return { standing: null, place: afterEnd(call, place) };
  const because = passedAtOnce(call);
  if (because) return { standing: { kind: "passed", because }, place };

  const { since, blocker } = place;
  const until = since === null ? null : since + turnMilliseconds;
  const isOver = until !== null && now >= until;
  const blocking = { since, blocker: blocker ?? { bot: call.bot, untilMilliseconds: until } };
  if (isAnswering(call)) return { standing: { kind: "answering", untilMilliseconds: until }, place: isOver ? { since: until, blocker } : blocking };
  if (blocker) return { standing: { kind: "waits", for: blocker.bot, untilMilliseconds: blocker.untilMilliseconds }, place };
  if (until === null) return { standing: { kind: "waits", for: null, untilMilliseconds: null }, place };
  return isOver ? { standing: { kind: "passed", because: "noAnswer" }, place: { since: until, blocker } } : { standing: { kind: "next", untilMilliseconds: until }, place: blocking };
}

export function turnsOf({ message, writtenAtMilliseconds, calls }: TurnMessage, countingSinceMilliseconds: number | null, now: number): readonly RoomTurn[] {
  let place: Place = { since: countingSinceMilliseconds === null ? null : Math.max(writtenAtMilliseconds, countingSinceMilliseconds), blocker: null };
  return calls.flatMap((call) => {
    const step = stepOf(call, place, now);
    place = step.place;
    return step.standing && call.isOldestOfDelivery ? [{ bot: call.bot, message, ...step.standing }] : [];
  });
}
