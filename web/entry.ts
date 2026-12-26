import { keepToken } from "./token.ts";

export type Entry = {
  readonly token: () => string | null;
  readonly change: (token: string) => void;
  // A request that can end this token, with the new one in its answer. The page waits for it before it says that it was refused.
  readonly during: <Result>(run: () => Promise<Result>) => Promise<Result>;
  readonly settled: () => Promise<void>;
};

export function createEntry(first: string | null, storage: Pick<Storage, "setItem">, onChange: (token: string) => void): Entry {
  let token = first;
  let running: Promise<unknown> = Promise.resolve();
  return {
    token: () => token,
    change: (next) => {
      token = next;
      keepToken(storage, next);
      onChange(next);
    },
    during: (run) => {
      const own = run();
      running = Promise.allSettled([running, own]);
      return own;
    },
    settled: async () => void (await running),
  };
}
