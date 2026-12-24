import type { Conversations, Entry, Found } from "../ports/conversations.ts";
import { type Turn, turnOf } from "./turn.ts";

type Followed = {
  readonly mark: string;
  readonly folder: string;
  readonly conversation: string;
  readonly position: string;
  readonly entries: readonly Entry[];
  readonly changedAtMilliseconds: number;
};

export type Asked = {
  readonly bot: number;
  readonly mark: string;
  readonly folder: string;
  readonly conversations: Pick<Conversations, "read">;
  readonly find: () => Promise<Found | null>;
};

export type ReadTurn = { readonly turn: Turn; readonly changedAtMilliseconds: number };

export type TurnReader = {
  readonly read: (asked: Asked) => Promise<ReadTurn | null>;
  readonly forget: (bot: number) => void;
};

const withoutOlderReplies = (entries: readonly Entry[]): readonly Entry[] => entries.filter(({ kind }, index) => kind !== "step" && !(kind === "reply" && entries[index + 1]?.kind === "reply"));

export function createTurnReader(now: () => number): TurnReader {
  const followed = new Map<number, Followed>();

  async function begin({ mark, folder, find }: Asked): Promise<Followed | null> {
    const found = await find();
    return found && { mark, folder, conversation: found.conversation, position: found.position, entries: [], changedAtMilliseconds: now() };
  }

  async function goOn(from: Followed, conversations: Asked["conversations"]): Promise<Followed | null> {
    const { entries, position, startsAgain, hasMore } = await conversations.read(from.folder, from.conversation, from.position);
    if (startsAgain) return null;
    const changedAtMilliseconds = position === from.position ? from.changedAtMilliseconds : now();
    const next = { ...from, position, entries: withoutOlderReplies([...from.entries, ...entries]), changedAtMilliseconds };
    return hasMore ? goOn(next, conversations) : next;
  }

  async function read(asked: Asked): Promise<ReadTurn | null> {
    const { bot, mark } = asked;
    const known = followed.get(bot);
    const continued = known?.mark === mark ? await goOn(known, asked.conversations) : null;
    const start = continued ? null : await begin(asked);
    const reached = continued ?? (start && (await goOn(start, asked.conversations)));
    followed.delete(bot);
    if (!reached) return null;
    followed.set(bot, reached);
    return { turn: turnOf(reached.entries, mark), changedAtMilliseconds: reached.changedAtMilliseconds };
  }

  return { read, forget: (bot) => void followed.delete(bot) };
}
