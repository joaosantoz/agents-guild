import { type Conversations, type Entry, type PageLimits, pageLimits } from "../ports/conversations.ts";
import type { QueueStore, SavedPlace, Target } from "../ports/deliveries.ts";
import { type ConversationOptions, type ConversationPart, createConversation, createConversationReading, failedCallsIn, numberOf, type PageEntry, textOf } from "./conversation.ts";

export type PartAround = ConversationPart & { readonly found: string | null };

export type ReadAround = (bot: number, target: Target) => Promise<PartAround | "notFound" | "agentNotConfigured">;

type Options = ConversationOptions & { readonly queue: Pick<QueueStore, "placeOf" | "lastMessageBefore"> };
type File = { readonly folder: string; readonly conversation: string; readonly conversations: Pick<Conversations, "readPage" | "positionOf"> };
type Asked = File & { readonly bot: number; readonly target: Target; readonly place: SavedPlace };
type Around = { readonly entries: readonly Entry[]; readonly shown: readonly PageEntry[]; readonly hasNewer: boolean };

// One for each side of the place.
const half: PageLimits = { characters: pageLimits.characters / 2, scanned: pageLimits.scanned / 2 };
const received: readonly PageEntry["kind"][] = ["message", "room", "typed"];

const isOf = (entry: PageEntry | undefined, delivery: number): boolean => entry !== undefined && "delivery" in entry && entry.delivery === delivery;

// The text to go on with a message has its delivery too, and no number.
function messageIn(entries: readonly PageEntry[], delivery: number): number {
  const first = entries.findIndex((entry) => isOf(entry, delivery) && (entry.kind === "room" || (entry.kind === "message" && entry.message !== null)));
  return first === -1 ? entries.findIndex((entry) => isOf(entry, delivery)) : first;
}

// An answer that isn't in the database with these words is the last text of the turn, when the part has the end of the turn.
function answerIn({ entries, shown, hasNewer }: Around, delivery: number, { answer }: SavedPlace): string | null {
  const same = answer && entries.findLast((entry) => entry.kind === "reply" && numberOf(entry, [answer]) !== null);
  if (same) return same.id;
  const start = messageIn(shown, delivery);
  const next = shown.findIndex(({ kind }, index) => index > start && received.includes(kind));
  if (start === -1 || (next === -1 && hasNewer)) return null;
  return shown.slice(start, next === -1 ? undefined : next).findLast(({ kind }) => kind === "reply")?.id ?? null;
}

function foundIn(around: Around, target: Target, place: SavedPlace): string | null {
  const { shown } = around;
  if ("message" in target) return shown.find((entry) => entry.kind === "sent" && entry.message === target.message)?.id ?? null;
  return target.what === "answer" ? answerIn(around, target.delivery, place) : (shown[messageIn(shown, target.delivery)]?.id ?? null);
}

export function createConversationAround(options: Options): ReadAround {
  const { queue } = options;
  const { open, shown } = createConversationReading(options);
  const readLast = createConversation(options);

  async function partAt(position: string, { bot, target, place, folder, conversation, conversations }: Asked) {
    const back = await conversations.readPage(folder, conversation, position, "back", half);
    const on = await conversations.readPage(folder, conversation, position, "on", half);
    // The file was replaced, so the position is of nothing.
    if (back.startsAgain || on.startsAgain) return null;
    const entries = [...back.entries, ...on.entries];
    const at = place.atMilliseconds;
    const [first, last] = [entries[0]?.atMilliseconds ?? at, entries.at(-1)?.atMilliseconds ?? at];
    // What was sent before the conversation began isn't shown, and what was sent at the place is, also when one side has no entry.
    const begins = back.older === null ? first : Math.min(first, at);
    const ends = on.hasNewer ? Math.max(last, at + 1) : null;
    const sent = entries.length ? queue.sentBy(bot, conversation, { since: { atMilliseconds: begins }, beforeMilliseconds: ends }) : [];
    const lastSent = on.hasNewer ? (sent.at(-1)?.message ?? queue.lastMessageBefore(bot, begins)) : queue.lastMessage();
    const { hasNewer } = on;
    const around = { entries, shown: shown(entries, sent, bot), hasNewer };
    return {
      before: back.older,
      around,
      part: {
        entries: around.shown,
        failedCalls: failedCallsIn(entries),
        older: back.older && textOf({ conversation, position: back.older, sent: begins }),
        newer: textOf({ conversation, position: on.newer, sent: lastSent }),
        hasNewer,
        startsAgain: false,
        found: foundIn(around, target, place),
      },
    };
  }

  async function partWith(asked: Asked): Promise<PartAround | null> {
    const { target, place, folder, conversation, conversations } = asked;
    const byTime = await conversations.positionOf(folder, conversation, { atMilliseconds: place.atMilliseconds });
    const first = byTime === null ? null : await partAt(byTime, asked);
    if (first?.part.found) return first.part;
    // An answer can be longer than one side. At the end of a part it always fits.
    const second = place.answer && first?.before ? await partAt(first.before, asked) : null;
    if (second?.part.found) return second.part;
    const byMark = place.mark === null ? null : await conversations.positionOf(folder, conversation, { mark: place.mark });
    const third = byMark === null ? null : await partAt(byMark, asked);
    if (!third || "message" in target) return null;
    const found = third.part.found ?? third.around.shown[messageIn(third.around.shown, target.delivery)]?.id;
    return found ? { ...third.part, found } : null;
  }

  return async (bot, target) => {
    const opened = await open(bot);
    if (typeof opened === "string") return opened;
    const { conversation } = opened;
    const place = conversation === null ? null : queue.placeOf(bot, target);
    const part = conversation !== null && place ? await partWith({ ...opened, conversation, bot, target, place }) : null;
    if (part) return part;
    const last = await readLast(bot, null, "back");
    return typeof last === "string" ? last : { ...last, found: null };
  };
}
