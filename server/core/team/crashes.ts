import type { Crash, CrashStore, CutRun, CutTurn } from "../ports/crashes.ts";
import type { createRuns, StartRequest } from "./run-start.ts";
import { spaceMilliseconds } from "./usage-limits.ts";

export const goOnAfterCrashText = "Your last turn was cut, because the computer or the program that holds your terminal stopped. Look at what you already did, and go on from there with the last message that you received. Don't repeat what is ready.";

// Why a turn can't go on now.
export type Stays = "botOff" | "cardChanged" | "checkNotConfirmed" | "cardRefused";

export type CrashView = Omit<Crash, "turns"> & { readonly turns: readonly (CutTurn & { readonly stays: Stays | null })[] };

export type CrashesOptions = {
  readonly store: CrashStore;
  readonly runs: Pick<ReturnType<typeof createRuns>, "start" | "refusalOf">;
  readonly onChange: () => void;
  readonly now: () => number;
};

export type Crashes = {
  readonly open: () => readonly CrashView[];
  // Answers the cuts that go on now. One that was taken before isn't there.
  readonly goOn: (crash: number, cuts: readonly number[]) => readonly number[];
  readonly close: (crash: number) => ReturnType<CrashStore["close"]>;
};

// The run is the last line of a card that nobody changed since. The database wants the length of a UUID, and the same name never starts two runs.
const requestOf = ({ id, version, check }: CutRun): StartRequest => ({ request: `crash-run-${String(id).padStart(26, "0")}`, version, lastLine: { source: "run", id }, check, missing: null, wasCut: true });

export function createCrashes({ store, runs, onChange, now }: CrashesOptions): Crashes {
  function staysBecause({ isOff, run }: CutTurn): Stays | null {
    if (isOff) return "botOff";
    const refusal = run && runs.refusalOf(run.card, requestOf(run));
    if (!refusal) return null;
    if (refusal === "stale") return "cardChanged";
    return refusal === "checkNotConfirmed" ? refusal : "cardRefused";
  }

  function startedCards(crash: number, cuts: readonly number[]): ReadonlyMap<number, number> {
    const turns = store.open().find(({ id }) => id === crash)?.turns ?? [];
    return new Map(
      turns.flatMap(({ delivery, run, isOff }) => {
        if (!run || isOff || !cuts.includes(delivery)) return [];
        const started = runs.start(run.card, requestOf(run));
        return started.kind === "started" ? [[delivery, started.run] as const] : [];
      }),
    );
  }

  return {
    open: () => store.open().map((crash) => ({ ...crash, turns: crash.turns.map((turn) => ({ ...turn, stays: staysBecause(turn) })) })),
    goOn: (crash, cuts) => {
      const goesOn = store.goOn(crash, cuts, goOnAfterCrashText, spaceMilliseconds, startedCards(crash, cuts), now());
      onChange();
      return goesOn;
    },
    close: (crash) => {
      const result = store.close(crash, now());
      onChange();
      return result;
    },
  };
}
