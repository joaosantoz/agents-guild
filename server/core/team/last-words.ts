import { type Entry, marksIn } from "../ports/conversations.ts";
import type { SilentRun } from "../ports/results.ts";
import type { LastWords } from "../ports/works.ts";
import type { TeamProgram } from "./sessions.ts";
import { createTurnReader, isReplyWithWords } from "./turn-reader.ts";

export const longestWords = 10_000;
const longestReading = 10_000;
const notReadable: LastWords = { kind: "notReadable" };

// A message of another run began another turn, so what comes after it is about another card. One that entered a turn is part of it. Any other header can be a quote.
export function lastWordsIn(entries: readonly Entry[], { mark, marksOfOthers }: Pick<SilentRun, "mark" | "marksOfOthers">): LastWords {
  const start = entries.findIndex((entry) => entry.kind === "received" && marksIn(entry.text).includes(mark));
  if (start === -1) return notReadable;
  const isOfOther = (entry: Entry) => entry.kind === "received" && !entry.enteredTurn && marksIn(entry.text).some((other) => marksOfOthers.includes(other));
  const next = entries.findIndex((entry, index) => index > start && isOfOther(entry));
  const last = entries.slice(start, next === -1 ? undefined : next).findLast(isReplyWithWords);
  if (!last) return { kind: "nothing" };
  const text = last.text.trim();
  return { kind: "written", text: text.slice(0, longestWords).toWellFormed(), atMilliseconds: last.atMilliseconds, isCut: text.length > longestWords };
}

export type LastWordsOptions = {
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onError: (bot: number, error: unknown) => void;
};

// The user is asked also when the conversation can't be read, or when it takes too long.
export function createLastWords({ programs, now, after, onError }: LastWordsOptions): (run: SilentRun) => Promise<LastWords> {
  async function read(run: SilentRun): Promise<LastWords> {
    const { agent, folder, conversation, mark, delivery, bot, startedAtMilliseconds } = run;
    const conversations = programs.get(agent)?.conversations;
    if (!conversations) return notReadable;
    const turn = await createTurnReader(now).read({ delivery, bot, mark, folder, conversations, find: () => conversations.find(folder, mark, startedAtMilliseconds, conversation) });
    return turn ? lastWordsIn(turn.entries, run) : notReadable;
  }

  return (run) => {
    const { promise, resolve } = Promise.withResolvers<LastWords>();
    const cancel = after(longestReading, () => resolve(notReadable));
    const words = read(run).catch((error: unknown) => {
      onError(run.bot, error);
      return notReadable;
    });
    return Promise.race([words, promise]).finally(cancel);
  };
}
