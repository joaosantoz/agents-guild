import type { SessionBot } from "../ports/sessions.ts";
import type { Terminal } from "../ports/terminals.ts";
import type { RoomTurnsStore } from "../ports/room-turns.ts";
import { type OtherWork, type RoomClock, type RoomTurns, turnsIn } from "./room-turns.ts";
import { terminalOf } from "./seen.ts";

export const beat = 30_000;
const longestGap = 2 * beat;
export const graceAfterStart = 30_000;

export type RoomLoopOptions = {
  readonly store: RoomTurnsStore;
  readonly isPaused: () => boolean;
  readonly bot: (id: number) => SessionBot | null;
  readonly terminals: () => readonly Terminal[];
  readonly isConnected: () => boolean;
  readonly isAtRest?: (bot: number, session: number) => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly wake: (bot: number) => void;
  readonly onChange: () => void;
  readonly onError: (error: unknown) => void;
};

export type RoomLoop = {
  readonly ask: () => void;
  readonly clock: () => RoomClock;
  readonly sight: () => Pick<RoomClock, "isConnected" | "workOf">;
  readonly stop: () => void;
};

export function createRoomLoop({ store, isPaused, bot, terminals, isConnected, isAtRest, now, after, wake, onChange, onError }: RoomLoopOptions): RoomLoop {
  let lastLook: { readonly atMilliseconds: number; readonly wasConnected: boolean; readonly hadCalls: boolean } | null = null;
  let connectedAt: number | null = null;
  let sentToLook: ReadonlySet<number> = new Set();
  let isAsked = false;
  let isStopped = false;
  let cancel: (() => void) | null = null;

  const isLate = () => lastLook !== null && now() - lastLook.atMilliseconds > longestGap;
  const graceLeft = () => Math.max(0, (connectedAt ?? -Infinity) + graceAfterStart - now());
  const isCounting = () => isConnected() && lastLook?.wasConnected === true && !isLate() && graceLeft() === 0;

  function workOf(id: number): OtherWork {
    const known = bot(id);
    const status = known && terminalOf(known, terminals())?.status?.state;
    if (status === "blocked") return "asking";
    if (known?.session && isAtRest?.(id, known.session.id)) return null;
    return status === "working" ? "working" : null;
  }

  const sight = () => ({ isConnected: isCounting(), workOf });
  const clock = (): RoomClock => ({ ...sight(), countingSinceMilliseconds: store.countingSince(), isPaused: isPaused() });

  function hadGap(): boolean {
    if (!isConnected() || connectedAt === null || !lastLook) return false;
    return !lastLook.wasConnected || (lastLook.hadCalls && isLate());
  }

  function wakeFreed(rooms: readonly RoomTurns[], lines: ReturnType<RoomTurnsStore["roomLines"]>): void {
    const waits = new Set(rooms.flatMap((room) => [...room.waits.keys()]));
    const goes = lines.flatMap(({ called }) => called).filter(({ state, delivery }) => state === "waiting" && !waits.has(delivery));
    const freed = goes.filter(({ delivery }) => !sentToLook.has(delivery));
    sentToLook = new Set(goes.map(({ delivery }) => delivery));
    new Set(freed.map((called) => called.bot)).forEach(wake);
  }

  function nextLook(rooms: readonly RoomTurns[]): number {
    const times = rooms.flatMap(({ turns, waits }) => [...turns, ...waits.values()]).flatMap((turn) => ("untilMilliseconds" in turn && turn.untilMilliseconds !== null && turn.untilMilliseconds > now() ? [turn.untilMilliseconds - now()] : []));
    return Math.min(beat, graceLeft() || beat, ...times);
  }

  function plan(milliseconds: number, run: () => void): void {
    cancel?.();
    cancel = after(milliseconds, run);
  }

  function lookAtRooms(): void {
    cancel?.();
    const wasCounting = isCounting();
    const lines = store.roomLines();
    const begins = hadGap() || (lines.length > 0 && isConnected() && !isPaused() && store.countingSince() === null);
    if (begins) store.beginCount(now());
    if (isConnected()) connectedAt ??= now();
    lastLook = { atMilliseconds: now(), wasConnected: isConnected(), hadCalls: lines.length > 0 };
    const current = clock();
    const rooms = lines.map((line) => turnsIn(line, current, now()));
    const passes = rooms.flatMap((room) => room.passes);
    if (passes.length) store.savePasses(passes, now());
    if (lines.length) plan(nextLook(rooms), ask);
    if (begins || passes.length || (lines.length > 0 && wasCounting !== isCounting())) onChange();
    wakeFreed(rooms, lines);
  }

  function look(): void {
    isAsked = false;
    if (isStopped) return;
    try {
      lookAtRooms();
    } catch (error) {
      plan(beat, ask);
      onError(error);
    }
  }

  function ask(): void {
    if (isAsked || isStopped) return;
    isAsked = true;
    queueMicrotask(look);
  }

  return {
    ask, clock, sight,
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
