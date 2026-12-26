const tickMilliseconds = 10_000;
const longestGap = 60_000;

type WakeOptions = {
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onWake: () => void;
  readonly onError: (error: unknown) => void;
};

export type Wake = { readonly since: () => number; readonly start: () => void; readonly stop: () => void };

// A timer doesn't count the time that the computer sleeps, so a tick that comes very late tells that it woke.
export function createWake({ now, after, onWake, onError }: WakeOptions): Wake {
  let awakeSince = now();
  let lastSeen = awakeSince;
  let cancel: (() => void) | null = null;
  let isOwed = false;

  function look(): boolean {
    const time = now();
    const hasSlept = time - lastSeen > longestGap;
    // A clock that went back must not leave the start in the future.
    awakeSince = hasSlept ? time : Math.min(awakeSince, time);
    lastSeen = time;
    return hasSlept;
  }

  function tellWake(): void {
    try {
      onWake();
      isOwed = false;
    } catch (error) {
      if (!isOwed) onError(error);
      isOwed = true;
    }
  }

  function tick(): void {
    cancel = after(tickMilliseconds, tick);
    if (look() || isOwed) tellWake();
  }

  return {
    since: () => {
      if (look()) tellWake();
      return awakeSince;
    },
    start: () => {
      cancel ??= after(tickMilliseconds, tick);
    },
    stop: () => {
      cancel?.();
      cancel = null;
    },
  };
}
