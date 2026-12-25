const lookInterval = 5000;
const soon = 1000;
const longestReading = 12_000;

export type FollowerOptions<Wait> = {
  readonly pending: () => readonly Wait[];
  readonly keyOf: (wait: Wait) => number;
  readonly botOf: (wait: Wait) => number;
  readonly keepOnly: (bot: number, keys: readonly number[]) => void;
  // Returns true when the turn may be over in a moment.
  readonly look: (wait: Wait) => Promise<boolean>;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export type Follower = { readonly start: () => void; readonly stop: () => void };

export function createFollower<Wait>({ pending, keyOf, botOf, keepOnly, look, after, onError }: FollowerOptions<Wait>): Follower {
  const reading = new Set<number>();
  const failing = new Set<number>();
  let followed: readonly number[] = [];
  let isStopped = false;
  let cancel: (() => void) | null = null;

  async function tryLook(wait: Wait): Promise<boolean> {
    const key = keyOf(wait);
    reading.add(key);
    try {
      const isSoon = await look(wait);
      failing.delete(key);
      return isSoon;
    } catch (error) {
      if (!isStopped && !failing.has(key)) onError(botOf(wait), error);
      failing.add(key);
      return false;
    } finally {
      reading.delete(key);
    }
  }

  // A reading that takes too long goes on alone, so one bot can't stop the others.
  function inTime(work: Promise<boolean>): Promise<boolean> {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const cancelLimit = after(longestReading, () => resolve(false));
    return Promise.race([work, promise]).finally(cancelLimit);
  }

  async function lookAtAll(): Promise<void> {
    let isSoon = false;
    try {
      const found = pending();
      const bots = [...new Set(found.map(botOf))];
      new Set([...followed, ...bots]).forEach((bot) => keepOnly(bot, found.map(keyOf)));
      followed = bots;
      isSoon = (await Promise.all(found.filter((wait) => !reading.has(keyOf(wait))).map((wait) => inTime(tryLook(wait))))).includes(true);
    } catch (error) {
      onError(0, error);
    }
    if (!isStopped) cancel = after(isSoon ? soon : lookInterval, () => void lookAtAll());
  }

  return {
    start: () => void lookAtAll(),
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
