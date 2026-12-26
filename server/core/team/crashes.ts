import type { Crash, CrashStore, CutMessage, CutRun, CutTurn } from "../ports/crashes.ts";
import type { createRuns, StartRequest } from "./run-start.ts";
import { spaceMilliseconds } from "./usage-limits.ts";

const mostFirstWords = 120;
const authorOf = ({ author, bot }: CutMessage): string => ({ user: "the user", bot: `the bot ${bot ?? ""}`.trim(), app: "the app" })[author];

export function firstWordsOf(text: string): string {
  const letters = [...text.replaceAll(/\s+/g, " ").trim()];
  return `${letters.slice(0, mostFirstWords).join("")}${letters.length > mostFirstWords ? "…" : ""}`;
}

// On one line and between quotes, because the message goes in the name of the user and these words may be of a bot.
function beginningOf(text: string): string {
  const words = firstWordsOf(text);
  return words === "" ? "It has no text." : `It begins with ${JSON.stringify(words)}.`;
}

export const goOnAfterCrashText = (message: CutMessage): string =>
  `Your turn on one message was cut, because the computer or the program that holds your terminal stopped. The message is from ${authorOf(message)}, written at ${new Date(message.writtenAtMilliseconds).toISOString()}. ${beginningOf(message.text)}\nOther messages may have come after it. Look at what you already did for that message, and finish only what is missing. If all of it is done, say so.`;

// Why a turn can't go on now.
export type Stays = "botOff" | "cardChanged" | "checkNotConfirmed" | "cardRefused";

export type CrashView = Omit<Crash, "turns"> & { readonly turns: readonly (CutTurn & { readonly stays: Stays | null })[] };

export type CrashesOptions = {
  readonly store: CrashStore;
  readonly runs: Pick<ReturnType<typeof createRuns>, "start" | "refusalOf">;
  // It changes with each write on the board, also the confirmation of a Check.
  readonly boardRevision: () => string;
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

export function createCrashes({ store, runs, boardRevision, onChange, now }: CrashesOptions): Crashes {
  let seen: { readonly key: string; readonly crashes: readonly CrashView[] } | null = null;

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
    // Every state of the page asks for this list, and a reason builds the whole text of a card. So the reasons are read again only after a change.
    open: () => {
      const crashes = store.open();
      if (crashes.length === 0) return [];
      const key = JSON.stringify([boardRevision(), crashes]);
      if (seen?.key !== key) seen = { key, crashes: crashes.map((crash) => ({ ...crash, turns: crash.turns.map((turn) => ({ ...turn, stays: staysBecause(turn) })) })) };
      return seen.crashes;
    },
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
