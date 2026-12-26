import type { CardView } from "../ports/board.ts";
import type { ResultStore, SilenceEffect, SilentRun } from "../ports/results.ts";
import { runReasons, runStoppedByUser } from "../ports/runs.ts";
import type { BackgroundFollower, BackgroundView } from "./background.ts";
import { createFollower, type Follower } from "./follower.ts";
import { reminderText } from "./run-text.ts";
import { stillnessIn, type StillnessOptions } from "./stillness.ts";
import { isEndOfStop, isTurnOver, type Stillness } from "./turn-end.ts";

export const longestWorkWait = 60 * 60 * 1000;
// After a start, the server needs a moment to see the terminals and the work in the background again.
export const graceForReminders = 30_000;

type Seen = { readonly isSameSession: boolean; readonly still: Stillness; readonly view: BackgroundView; readonly awakeSince: number; readonly now: number };

// Every work that began in the run counts, also before its last message, such as a reminder, went out. The limit is always the one of the end of that message.
export function worksOfRun({ startedAtMilliseconds: runStart }: Pick<SilentRun, "startedAtMilliseconds">, view: BackgroundView) {
  return view.kind === "known" ? view.works.filter(({ startedAtMilliseconds }) => startedAtMilliseconds >= runStart) : [];
}

// The view leaves out the newest works when there are many, so one of them may be of this run.
const mayStillWork = (run: Pick<SilentRun, "startedAtMilliseconds">, view: BackgroundView): boolean => worksOfRun(run, view).length > 0 || (view.kind === "known" && view.total > view.works.length);

// The work sleeps with the computer, so the hour begins again when it wakes.
export function isTimeToRemind(run: Pick<SilentRun, "startedAtMilliseconds" | "endedAtMilliseconds">, { isSameSession, still, view, awakeSince, now }: Seen): boolean {
  if (!isSameSession || now - Math.max(run.endedAtMilliseconds, awakeSince) >= longestWorkWait) return true;
  return !mayStillWork(run, view) && isTurnOver({ kind: "open" }, still, now);
}

// A turn of a second doesn't take the line of the user away and bring it back.
export const surelyWorks = 10_000;

// The bot works again, which counts only once, or a work of the run goes on. Here the hour doesn't begin again when the computer wakes, or a server that was left running would take the question away at each start.
export function goesOnAlone(run: Pick<SilentRun, "startedAtMilliseconds" | "endedAtMilliseconds" | "wasTakenBack">, { isSameSession, still, view, now }: Omit<Seen, "awakeSince">): boolean {
  if (!isSameSession) return false;
  const works = !run.wasTakenBack && still.status === "working" && now - still.statusChangedAtMilliseconds >= surelyWorks;
  return works || (worksOfRun(run, view).length > 0 && now - run.endedAtMilliseconds < longestWorkWait);
}

export function effectOfSilence({ run, key, wasReminded, allowsWorktree }: Pick<SilentRun, "run" | "key" | "wasReminded" | "allowsWorktree">, view: CardView | null, team: string): SilenceEffect {
  if (view?.card.place !== "doing") return { kind: "end", end: { state: "not finished", reason: runReasons.withoutResult, by: "app" } };
  return wasReminded ? { kind: "ask" } : { kind: "remind", text: reminderText({ team, key, run, allowsWorktree }) };
}

export type RemindersOptions = Omit<StillnessOptions, "background"> & {
  readonly store: Pick<ResultStore, "silentRuns" | "endSilence" | "takeBackQuestion">;
  readonly background: Pick<BackgroundFollower, "isAtRest" | "viewOf">;
  readonly team: string;
  readonly awakeSince: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSettled: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export function followReminders({ store, team, awakeSince, after, onSettled, onError, ...sight }: RemindersOptions): Follower {
  const { sessions, background, now } = sight;
  const stillnessOf = stillnessIn(sight);
  let cancelGrace: (() => void) | null = null;

  async function look(run: SilentRun): Promise<boolean> {
    const { bot, session, endedAtMilliseconds, stopAskedAtMilliseconds } = run;
    const still = stillnessOf(run, endedAtMilliseconds);
    const seen = { isSameSession: sessions.bot(bot)?.session?.id === session, still, view: background.viewOf(bot, session), awakeSince: awakeSince(), now: now() };
    if (run.asksUser) {
      if (!goesOnAlone(run, seen)) return false;
      store.takeBackQuestion(run);
      onSettled();
      return false;
    }
    const hasStopWorked = isEndOfStop(stopAskedAtMilliseconds, [still.statusChangedAtMilliseconds]) || (stopAskedAtMilliseconds !== null && background.isAtRest(bot, session));
    if (hasStopWorked && isTurnOver({ kind: "open" }, still, now())) {
      store.endSilence(run, () => ({ kind: "end", end: runStoppedByUser }), now());
      onSettled();
      return false;
    }
    if (!isTimeToRemind(run, seen)) return false;
    store.endSilence(run, (silent, view) => effectOfSilence(silent, view, team), now());
    onSettled();
    return false;
  }

  const follower = createFollower({ pending: store.silentRuns, keyOf: ({ run }) => run, botOf: ({ bot }) => bot, keepOnly: () => undefined, look, after, onError });

  return {
    start: () => void (cancelGrace = after(graceForReminders, follower.start)),
    stop: () => {
      cancelGrace?.();
      follower.stop();
    },
  };
}
