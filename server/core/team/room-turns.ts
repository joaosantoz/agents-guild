import type { RoomCall, RoomCalled, RoomLine } from "../ports/room-turns.ts";

export const turnMilliseconds = 2 * 60_000;
export const headStart = 10_000;

export type OtherWork = "working" | "asking" | null;

export type PassedBecause = "botOff" | "botHeld" | "inAnotherTurn" | "questionOpen" | "noAnswer";

export type RoomTurn = { readonly bot: number; readonly message: number } & (
  | { readonly kind: "answering"; readonly untilMilliseconds: number | null }
  | { readonly kind: "next"; readonly untilMilliseconds: number }
  | { readonly kind: "waits"; readonly for: number | null; readonly untilMilliseconds: number | null }
  | { readonly kind: "passed"; readonly because: PassedBecause }
);

export type TurnWait = { readonly for: number; readonly untilMilliseconds: number | null };

export type RoomTurns = {
  readonly turns: readonly RoomTurn[];
  readonly waits: ReadonlyMap<number, TurnWait>;
  readonly passes: readonly number[];
};

export type RoomClock = {
  readonly countingSinceMilliseconds: number | null;
  readonly isPaused: boolean;
  readonly isConnected: boolean;
  readonly workOf: (bot: number) => OtherWork;
};

type Holder = { readonly called: RoomCalled; readonly beginsAt: number; readonly goesAt: number };
type Search = { readonly held: Holder | null; readonly start: number; readonly passes: ReadonlyMap<number, PassedBecause> };
type Late = { readonly called: RoomCalled; readonly passedAt: number };

const isAnswering = ({ state }: RoomCalled): boolean => state === "sending" || state === "arrived";
const inOrder = (one: RoomCall, other: RoomCall): number => one.calledAtMilliseconds - other.calledAtMilliseconds || one.message - other.message || one.position - other.position;
const latest = (...times: readonly (number | null | undefined)[]): number => Math.max(...times.map((time) => time ?? -Infinity));

const firstCall = ({ calls }: RoomCalled): RoomCall | null => calls.toSorted(inOrder)[0] ?? null;
const inCallOrder = (one: RoomCalled, other: RoomCalled): number => {
  const [first, second] = [firstCall(one), firstCall(other)];
  return first && second ? inOrder(first, second) : 0;
};
const passedAtOf = ({ calls }: RoomCalled): number => Math.min(...calls.map(({ passedAtMilliseconds }) => passedAtMilliseconds ?? Infinity));
const reservedCall = (called: RoomCalled): RoomCall | null => (passedAtOf(called) === Infinity ? firstCall(called) : null);

function whyPassed(called: RoomCalled, { isConnected, workOf }: RoomClock): PassedBecause | null {
  if (!called.isBotOn) return "botOff";
  if (called.isBotHeld || called.state === "unconfirmed") return "botHeld";
  if (called.isInAnotherTurn) return "inAnotherTurn";
  if (isAnswering(called) || !isConnected) return null;
  const work = workOf(called.bot);
  if (work === "asking") return "questionOpen";
  return work === "working" ? "inAnotherTurn" : null;
}

function beginningOf({ lastEndAtMilliseconds, lastPassAtMilliseconds, lastLateTurn }: RoomLine, countingSince: number | null): number {
  const lateEnd = lastLateTurn && Math.min(lastLateTurn.endedAtMilliseconds, lastLateTurn.sendingAtMilliseconds + turnMilliseconds);
  return latest(countingSince, lastEndAtMilliseconds, lastPassAtMilliseconds, lateEnd);
}

export function turnsIn(line: RoomLine, clock: RoomClock, now: number): RoomTurns {
  const { countingSinceMilliseconds: countingSince, isPaused, isConnected } = clock;
  const isCounting = countingSince !== null && !isPaused && isConnected;
  const open = line.called.filter(({ calls }) => calls.length > 0);
  const lateOnes: Late[] = open.filter((called) => !reservedCall(called)).map((called) => ({ called, passedAt: passedAtOf(called) }));
  const isReady = (called: RoomCalled) => called.state === "waiting" && whyPassed(called, clock) === null;

  const endOfLate = ({ called }: Late) => (called.sendingAtMilliseconds ?? -Infinity) + turnMilliseconds;
  const lateTurns = lateOnes.filter(({ called, passedAt }) => isAnswering(called) && (called.sendingAtMilliseconds ?? -Infinity) >= passedAt);
  const lateNow = lateTurns.find((late) => !isCounting || now < endOfLate(late)) ?? null;

  const reserved = open.flatMap((called) => {
    const call = reservedCall(called);
    return call ? [{ called, call }] : [];
  }).toSorted((one, other) => inOrder(one.call, other.call));

  function searchFrom(index: number, start: number, passes: ReadonlyMap<number, PassedBecause>): Search {
    const next = reserved[index];
    if (!next) return { held: null, start, passes };
    const { called, call } = next;
    const lateBefore = lateOnes.filter(({ called: late, passedAt }) => late.state === "waiting" && passedAt < call.calledAtMilliseconds);
    const comesAt = latest(start, call.calledAtMilliseconds);
    const beginsAt = comesAt + lateBefore.length * headStart;
    const goesAt = comesAt + lateBefore.filter((late) => isReady(late.called)).length * headStart;
    const isOver = isCounting && now >= beginsAt + turnMilliseconds;
    const because = lateNow ? null : (whyPassed(called, clock) ?? (isOver ? "noAnswer" : null));
    if (!because) return { held: { called, beginsAt, goesAt }, start, passes };
    return searchFrom(index + 1, latest(start, now), new Map([...passes, [called.delivery, because]]));
  }

  const { held, start, passes } = searchFrom(0, latest(beginningOf(line, countingSince), ...lateTurns.filter((late) => late !== lateNow).map(endOfLate)), new Map());
  const holderCall = held && reservedCall(held.called);
  const untilOfHolder = held && isCounting && !lateNow ? held.beginsAt + turnMilliseconds : null;
  const late = [...lateOnes, ...reserved.filter(({ called }) => passes.has(called.delivery)).map(({ called }) => ({ called, passedAt: now }))].toSorted((one, other) => one.passedAt - other.passedAt || inCallOrder(one.called, other.called));
  const readyLate = late.filter(({ called }) => isReady(called));

  const behindLateTurn: TurnWait | null = lateNow && { for: lateNow.called.bot, untilMilliseconds: isCounting ? endOfLate(lateNow) : null };
  const behindHolder: TurnWait | null = held && { for: held.called.bot, untilMilliseconds: untilOfHolder };

  function waitOfHolder(): TurnWait | null {
    const [first] = readyLate;
    if (behindLateTurn) return behindLateTurn;
    return held && first && now < held.goesAt ? { for: first.called.bot, untilMilliseconds: held.goesAt } : null;
  }

  function waitOfLate({ called, passedAt }: Late): TurnWait | null {
    if (behindLateTurn) return behindLateTurn;
    if (held && holderCall && (isAnswering(held.called) || holderCall.calledAtMilliseconds <= passedAt)) return behindHolder;
    const [first] = readyLate;
    const goesAt = start + Math.max(0, readyLate.findIndex((other) => other.called === called)) * headStart;
    return first && first.called !== called && now < goesAt ? { for: first.called.bot, untilMilliseconds: goesAt } : null;
  }

  const waitOfReserved = (called: RoomCalled) => (called === held?.called ? waitOfHolder() : (behindLateTurn ?? behindHolder));
  const waitOf = (called: RoomCalled): TurnWait | null => {
    const passedOne = late.find((other) => other.called === called);
    return passedOne ? waitOfLate(passedOne) : waitOfReserved(called);
  };

  function turnOf(called: RoomCalled): RoomTurn {
    const it = { bot: called.bot, message: firstCall(called)?.message ?? 0 };
    const passedOne = late.find((other) => other.called === called);
    if (isAnswering(called)) return { ...it, kind: "answering", untilMilliseconds: called === held?.called ? untilOfHolder : null };
    if (passedOne) return { ...it, kind: "passed", because: passes.get(called.delivery) ?? whyPassed(called, clock) ?? "noAnswer" };
    const wait = waitOf(called);
    if (wait && (isCounting || lateNow || (held && isAnswering(held.called)))) return { ...it, kind: "waits", ...wait };
    return untilOfHolder === null ? { ...it, kind: "waits", for: null, untilMilliseconds: null } : { ...it, kind: "next", untilMilliseconds: untilOfHolder };
  }

  const order = [...reserved.map(({ called }) => called), ...lateOnes.map(({ called }) => called)];
  return {
    turns: order.map(turnOf),
    waits: new Map(order.filter(({ state }) => state === "waiting").flatMap((called) => {
      const wait = waitOf(called);
      return wait ? [[called.delivery, wait] as const] : [];
    })),
    passes: isCounting ? [...passes.keys()] : [],
  };
}
