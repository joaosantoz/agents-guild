import type { Direction, Entry } from "../ports/conversations.ts";
import type { QueueStore, SavedAnswer, Sent } from "../ports/deliveries.ts";
import type { ShownQuote } from "../ports/quotes.ts";
import type { SessionStore } from "../ports/sessions.ts";
import { receivedIn } from "./received.ts";
import type { TeamProgram } from "./sessions.ts";
import { startOf } from "./text.ts";

type Common = { readonly id: string; readonly atMilliseconds: number };
type StateOf = Pick<Sent, "state" | "waitCancelledAtMilliseconds">;
type Written = Common & { readonly text: string; readonly cutFrom: number | null };

export type PageEntry =
  | (Written & { readonly kind: "message"; readonly author: Sent["author"]; readonly delivery: number; readonly message: number | null; readonly quote: ShownQuote | null } & StateOf)
  | (Written & { readonly kind: "room"; readonly room: number; readonly roomName: string; readonly delivery: number } & StateOf)
  | (Written & { readonly kind: "typed" })
  | (Written & { readonly kind: "reply"; readonly message: number | null })
  | (Common & { readonly kind: "step"; readonly title: string })
  | (Common & { readonly kind: "ended"; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null });

export type ConversationPart = {
  readonly entries: readonly PageEntry[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
};

export type ConversationOptions = {
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation">;
  readonly queue: Pick<QueueStore, "sentWith" | "answersOf" | "quotesOf">;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
};

export type ReadConversation = (bot: number, position: string | null, direction: Direction) => Promise<ConversationPart | "notFound" | "agentNotConfigured">;

const longestText = 64 * 1024;
const longestPart = 512 * 1024;
const longestTitle = 300;

function withinLimit(entries: readonly PageEntry[]): readonly PageEntry[] {
  let left = longestPart;
  return entries.map((entry) => {
    if (!("text" in entry)) return entry;
    const text = startOf(entry.text, Math.min(longestText, left));
    left -= new TextEncoder().encode(JSON.stringify(text)).length;
    return { ...entry, text, cutFrom: text.length < entry.text.length ? entry.text.length : null };
  });
}

function numberOf({ text, atMilliseconds }: Extract<Entry, { kind: "reply" }>, answers: readonly SavedAnswer[]): number | null {
  const isSame = (answer: SavedAnswer) => answer.text === text.toWellFormed() && answer.sentAtMilliseconds <= atMilliseconds && atMilliseconds <= answer.savedAtMilliseconds;
  return answers.find(isSame)?.message ?? null;
}

function placeIn(text: string | null): { readonly conversation: string; readonly position: string } | null {
  const end = text?.lastIndexOf("/") ?? -1;
  return text === null || end === -1 ? null : { conversation: text.slice(0, end), position: text.slice(end + 1) };
}

export function createConversation({ sessions, queue, programs }: ConversationOptions): ReadConversation {
  function answersIn(entries: readonly Entry[], bot: number): readonly SavedAnswer[] {
    const times = entries.filter(({ kind }) => kind === "reply").map(({ atMilliseconds }) => atMilliseconds);
    return times.length ? queue.answersOf(bot, { from: Math.min(...times), to: Math.max(...times) }) : [];
  }

  function viewOf(entry: Entry, bot: number, answers: readonly SavedAnswer[]): readonly PageEntry[] {
    const { id, atMilliseconds } = entry;
    if (entry.kind === "began" || entry.kind === "notice" || entry.kind === "work" || entry.kind === "receipt") return [];
    if (entry.kind === "step") return [{ kind: "step", id, atMilliseconds, title: startOf(entry.title, longestTitle) }];
    if (entry.kind === "ended") return [{ kind: "ended", id, atMilliseconds, how: entry.how, reason: entry.reason && startOf(entry.reason, longestTitle) }];
    if (entry.kind === "reply") return [{ kind: "reply", id, atMilliseconds, text: entry.text, cutFrom: null, message: numberOf(entry, answers) }];
    return receivedIn(entry.text, (marks) => queue.sentWith(bot, marks)).map(({ text, sent }, index) => {
      const common = { id: index ? `${id}/${index}` : id, atMilliseconds, text, cutFrom: null };
      if (!sent) return { kind: "typed", ...common };
      const { author, delivery, message, room, waitCancelledAtMilliseconds } = sent;
      const state: StateOf = { state: sent.state, ...(waitCancelledAtMilliseconds !== undefined && { waitCancelledAtMilliseconds }) };
      if (room && sent.kind === "message") return { kind: "room", ...common, room: room.id, roomName: room.name, delivery, ...state };
      if (sent.kind === "goOn") return { kind: "message", ...common, author: { kind: "app" }, delivery, message: null, quote: null, ...state };
      return { kind: "message", ...common, author, delivery, message, quote: null, ...state };
    });
  }

  function withQuotes(entries: readonly PageEntry[]): readonly PageEntry[] {
    const numbers = entries.flatMap((entry) => (entry.kind === "message" && entry.message !== null ? [entry.message] : []));
    const quotes = queue.quotesOf(numbers);
    return entries.map((entry) => (entry.kind === "message" && entry.message !== null ? { ...entry, quote: quotes.get(entry.message) ?? null } : entry));
  }

  return async (id, position, direction) => {
    const bot = sessions.bot(id);
    if (!bot) return "notFound";
    const conversations = programs.get(bot.agent)?.conversations;
    if (!conversations) return "agentNotConfigured";
    const conversation = sessions.lastConversation(id);
    if (conversation === null || !(await conversations.exists(bot.folder, conversation))) return { entries: [], older: null, newer: null, hasNewer: false, startsAgain: position !== null };

    const place = placeIn(position);
    const known = place?.conversation === conversation ? place.position : null;
    const { entries, older, newer, hasNewer, startsAgain } = await conversations.readPage(bot.folder, conversation, known, direction);
    const answers = answersIn(entries, id);
    return {
      entries: withinLimit(withQuotes(entries.flatMap((entry) => viewOf(entry, id, answers)))),
      older: older && `${conversation}/${older}`,
      newer: `${conversation}/${newer}`,
      hasNewer,
      startsAgain: startsAgain || (position !== null && known === null),
    };
  };
}
