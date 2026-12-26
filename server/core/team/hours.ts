import type { HoursStore, PieceOwner } from "../ports/away.ts";

export const saveHoursEvery = 60_000;
export const daysOfHours = 30;
const day = 24 * 60 * 60_000;

export type HoursOptions = {
  readonly store: HoursStore;
  // The bots in a turn now.
  readonly working: () => readonly number[];
  readonly isConnected: () => boolean;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onError: (error: unknown) => void;
};

export type Hours = { readonly look: () => void; readonly start: () => void; readonly stop: () => void };

type Open = ReadonlyMap<PieceOwner, number>;

const none: Open = new Map();

// The server has pieces like the ones of a bot. A look that comes late means that nobody saw the bots, so everything begins again and the time between stays not known.
export function followHours({ store, working, isConnected, now, after, onError }: HoursOptions): Hours {
  let open: Open = none;
  let lastLook = -Infinity;
  let lastSave = -Infinity;
  let lastCleaning = -Infinity;
  let cancel: (() => void) | null = null;

  function clean(time: number): void {
    if (time - lastCleaning < day) return;
    store.removeBefore(time - daysOfHours * day);
    lastCleaning = time;
  }

  function lookNow(isLast: boolean): void {
    if (!isConnected()) {
      open = none;
      return;
    }
    const time = now();
    const before = time < lastLook || time - lastLook >= 2 * saveHoursEvery ? none : open;
    const owners: readonly PieceOwner[] = [null, ...new Set(working())];
    lastLook = time;
    const begun = owners.filter((owner) => !before.has(owner));
    const hasEnded = [...before.keys()].some((owner) => !owners.includes(owner));
    if (!isLast && !begun.length && !hasEnded && time - lastSave < saveHoursEvery) return;
    const ids = store.save([...before.values()], begun, time);
    const added = new Map(begun.map((owner, place) => [owner, ids[place]]));
    open = new Map(owners.flatMap((owner) => {
      const id = before.get(owner) ?? added.get(owner);
      return id === undefined ? [] : [[owner, id] as const];
    }));
    lastSave = time;
    clean(time);
  }

  function look(isLast = false): void {
    try {
      lookNow(isLast);
    } catch (error) {
      open = none;
      onError(error);
    }
  }

  function tick(): void {
    cancel = after(saveHoursEvery, tick);
    look();
  }

  return {
    look: () => {
      if (cancel) look();
    },
    start: () => {
      if (!cancel) tick();
    },
    stop: () => {
      if (cancel) look(true);
      cancel?.();
      cancel = null;
    },
  };
}
