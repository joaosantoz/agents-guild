const tickMilliseconds = 10_000;
const longestGap = 60_000;

type WakeOptions = {
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onWake: () => void;
};

export type Wake = { readonly since: () => number; readonly start: () => void; readonly stop: () => void };

// A timer doesn't count the time that the computer sleeps, so a tick that comes very late tells that it woke.
export function createWake({ now, after, onWake }: WakeOptions): Wake {
  let awakeSince = now();
  let lastSeen = awakeSince;
  let cancel: (() => void) | null = null;

  function look(): boolean {
    const time = now();
    const hasSlept = time - lastSeen > longestGap;
    // A clock that went back must not leave the start in the future.
    awakeSince = hasSlept ? time : Math.min(awakeSince, time);
    lastSeen = time;
    return hasSlept;
  }

  function tick(): void {
    cancel = after(tickMilliseconds, tick);
    if (look()) onWake();
  }

  return {
    since: () => {
      if (look()) onWake();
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
