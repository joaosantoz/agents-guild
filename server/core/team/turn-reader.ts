import type { Conversations, Entry, Found } from "../ports/conversations.ts";
import { otherMarksIn, type Turn, turnOf } from "./turn.ts";

type Followed = {
  readonly bot: number;
  readonly mark: string;
  readonly folder: string;
  readonly conversation: string;
  readonly position: string;
  readonly entries: readonly Entry[];
  readonly changedAtMilliseconds: number;
};

export type Asked = {
  readonly delivery: number;
  readonly bot: number;
  readonly mark: string;
  readonly folder: string;
  readonly conversations: Pick<Conversations, "read">;
  readonly find: () => Promise<Found | null>;
  readonly isOfRoom?: boolean;
};

export type ReadTurn = { readonly turn: Turn; readonly conversation: string; readonly entries: readonly Entry[]; readonly changedAtMilliseconds: number };

// Of these marks, the ones of messages that began to be sent to this bot after the one of `mark`.
export type LaterMarks = (bot: number, mark: string, others: readonly string[]) => readonly string[];

export type TurnReader = {
  readonly read: (asked: Asked) => Promise<ReadTurn | null>;
  readonly isFollowing: (delivery: number) => boolean;
  readonly keepOnly: (bot: number, deliveries: readonly number[]) => void;
};

export const isReplyWithWords = (entry: Entry | undefined): entry is Extract<Entry, { readonly kind: "reply" }> => entry?.kind === "reply" && entry.text.trim() !== "";

// A reply before a blank one stays, because it has the last words. The first step after an end stays, because it tells that the agent went on by itself.
const withoutOlderReplies = (entries: readonly Entry[]): readonly Entry[] =>
  entries.filter(({ kind }, index) => (kind !== "step" || entries[index - 1]?.kind === "ended") && !(kind === "reply" && isReplyWithWords(entries[index + 1])));

// Without `laterMarks`, every other mark counts as later, which leaves the turn open.
export function createTurnReader(now: () => number, laterMarks: LaterMarks = (_bot, _mark, others) => others): TurnReader {
  const followed = new Map<number, Followed>();

  async function begin({ bot, mark, folder, find }: Asked): Promise<Followed | null> {
    const found = await find();
    return found && { bot, mark, folder, conversation: found.conversation, position: found.position, entries: [], changedAtMilliseconds: now() };
  }

  async function goOn(from: Followed, conversations: Asked["conversations"]): Promise<Followed | null> {
    const { entries, position, startsAgain, hasMore } = await conversations.read(from.folder, from.conversation, from.position);
    if (startsAgain) return null;
    const changedAtMilliseconds = position === from.position ? from.changedAtMilliseconds : now();
    const next = { ...from, position, entries: withoutOlderReplies([...from.entries, ...entries]), changedAtMilliseconds };
    return hasMore ? goOn(next, conversations) : next;
  }

  async function read(asked: Asked): Promise<ReadTurn | null> {
    const { delivery, mark } = asked;
    const known = followed.get(delivery);
    followed.delete(delivery);
    const continued = known?.mark === mark ? await goOn(known, asked.conversations) : null;
    const start = continued ? null : await begin(asked);
    const reached = continued ?? (start && (await goOn(start, asked.conversations)));
    if (!reached) return null;
    followed.set(delivery, reached);
    const others = otherMarksIn(reached.entries, mark);
    const later = others.length ? laterMarks(asked.bot, mark, others) : [];
    return { turn: turnOf(reached.entries, mark, asked.isOfRoom, (other) => later.includes(other)), conversation: reached.conversation, entries: reached.entries, changedAtMilliseconds: reached.changedAtMilliseconds };
  }

  function keepOnly(bot: number, deliveries: readonly number[]): void {
    [...followed].filter(([delivery, known]) => known.bot === bot && !deliveries.includes(delivery)).forEach(([delivery]) => followed.delete(delivery));
  }

  return { read, isFollowing: (delivery) => followed.has(delivery), keepOnly };
}
