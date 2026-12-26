import type { ResultStore, SilentQuestion } from "../ports/results.ts";
import type { BackgroundFollower, BackgroundView } from "./background.ts";
import { createFollower, type Follower } from "./follower.ts";
import { longestWorkWait, worksOfRun } from "./reminders.ts";
import { stillnessIn, type StillnessOptions } from "./stillness.ts";
import type { Stillness } from "./turn-end.ts";

// A shorter turn would only make the line of the Inbox leave and come back.
export const shortestTurn = 5000;

type Seen = { readonly still: Pick<Stillness, "status" | "statusChangedAtMilliseconds">; readonly view: BackgroundView; readonly now: number };

// What already ran when the user was asked doesn't count after the hour of the works, or the question would leave and come back for ever.
export function worksAgain(question: Pick<SilentQuestion, "startedAtMilliseconds" | "endedAtMilliseconds" | "askedAtMilliseconds" | "isOnOtherCard">, { still, view, now }: Seen): boolean {
  const { endedAtMilliseconds, askedAtMilliseconds, isOnOtherCard } = question;
  if (isOnOtherCard) return false;
  const isInTurn = still.status === "working" && still.statusChangedAtMilliseconds >= askedAtMilliseconds && now - still.statusChangedAtMilliseconds >= shortestTurn;
  return isInTurn || worksOfRun(question, view).some(({ startedAtMilliseconds }) => startedAtMilliseconds >= askedAtMilliseconds || now - endedAtMilliseconds < longestWorkWait);
}

export type SilentQuestionsOptions = Omit<StillnessOptions, "background"> & {
  readonly store: Pick<ResultStore, "silentQuestions" | "takeBackQuestion">;
  readonly background: Pick<BackgroundFollower, "isAtRest" | "viewOf">;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSettled: () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

export function followSilentQuestions({ store, after, onSettled, onError, ...sight }: SilentQuestionsOptions): Follower {
  const { sessions, background, now } = sight;
  const stillnessOf = stillnessIn(sight);

  async function look(question: SilentQuestion): Promise<boolean> {
    const { bot, session, endedAtMilliseconds } = question;
    if (sessions.bot(bot)?.session?.id !== session) return false;
    if (!worksAgain(question, { still: stillnessOf(question, endedAtMilliseconds), view: background.viewOf(bot, session), now: now() })) return false;
    store.takeBackQuestion(question, now());
    onSettled();
    return false;
  }

  return createFollower({ pending: store.silentQuestions, keyOf: ({ run }) => run, botOf: ({ bot }) => bot, keepOnly: () => undefined, look, after, onError });
}
