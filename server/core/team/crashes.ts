import type { CrashStore } from "../ports/crashes.ts";
import type { createRuns } from "./run-start.ts";
import { spaceMilliseconds } from "./usage-limits.ts";

export const goOnAfterCrashText = "Your last turn was cut, because the computer or the program that holds your terminal stopped. Look at what you already did, and go on from there with the last message that you received. Don't repeat what is ready.";

// The database wants the length of a UUID.
const requestOf = (run: number): string => `crash-run-${String(run).padStart(26, "0")}`;

export type CrashesOptions = {
  readonly store: CrashStore;
  readonly start: ReturnType<typeof createRuns>["start"];
  readonly onChange: () => void;
  readonly now: () => number;
};

export type Crashes = { readonly goOn: (crash: number) => ReturnType<CrashStore["goOn"]> };

export function createCrashes({ store, start, onChange, now }: CrashesOptions): Crashes {
  // The run is the last line of a card that nobody changed since. The name of the request gives the same run to a second click.
  function startedCards(crash: number): ReadonlyMap<number, number> {
    const turns = store.open().find(({ id }) => id === crash)?.turns ?? [];
    return new Map(
      turns.flatMap(({ delivery, run }) => {
        if (!run) return [];
        const started = start(run.card, { request: requestOf(run.id), version: run.version, lastLine: { source: "run", id: run.id }, check: run.check, missing: null, wasCut: true });
        return started.kind === "started" ? [[delivery, started.run] as const] : [];
      }),
    );
  }

  return {
    goOn: (crash) => {
      const result = store.goOn(crash, goOnAfterCrashText, spaceMilliseconds, startedCards(crash), now());
      onChange();
      return result;
    },
  };
}
