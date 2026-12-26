import type { AnsweredPart, Direction, Entry, Page } from "../ports/conversations.ts";
import type { Doing } from "../ports/background.ts";
import type { QuestionAnswerStore } from "../ports/question-answers.ts";
import type { QueueStore, SavedAnswer, Sent, SentByBot } from "../ports/deliveries.ts";
import type { ShownFile, ShownImage } from "../ports/images.ts";
import type { SentReminder } from "../ports/own-reminders.ts";
import type { CardMessage } from "../ports/works.ts";
import type { ShownQuote } from "../ports/quotes.ts";
import type { SessionStore } from "../ports/sessions.ts";
import { longestWayOfStop } from "./turn-end.ts";
import type { TurnStopStore } from "../ports/turn-stops.ts";
import { receivedIn } from "./received.ts";
import type { TeamProgram } from "./sessions.ts";
import { longestWayOfAnswer } from "./question-answers.ts";
import { stepText } from "./step-text.ts";
import { startOf } from "./text.ts";

type Common = { readonly id: string; readonly atMilliseconds: number };
type StateOf = Pick<Sent, "state" | "waitCancelledAtMilliseconds">;
type Written = Common & { readonly text: string; readonly cutFrom: number | null };

export type PageEntry =
  | (Written & { readonly kind: "message"; readonly author: Sent["author"]; readonly delivery: number; readonly message: number | null; readonly quote: ShownQuote | null; readonly images?: readonly ShownImage[]; readonly files?: readonly ShownFile[]; readonly reminder?: SentReminder; readonly ofCard?: CardMessage; readonly enteredTurn?: true } & StateOf)
  | (Written & { readonly kind: "room"; readonly room: number; readonly roomName: string; readonly delivery: number } & StateOf)
  | (Written & { readonly kind: "typed" })
  | (Written & { readonly kind: "sent"; readonly message: number; readonly to: SentByBot["to"] })
  | (Written & { readonly kind: "reply"; readonly message: number | null })
  | (Common & { readonly kind: "step"; readonly title: string; readonly doing?: Doing; readonly call?: string })
  | (Common & { readonly kind: "answered"; readonly from: "page" | "terminal"; readonly parts: readonly AnsweredPart[] })
  | (Common & { readonly kind: "ended"; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null; readonly stoppedByUser?: { readonly card: number | null } });

export type ConversationPart = {
  readonly entries: readonly PageEntry[];
  readonly failedCalls: readonly string[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
};

export type ConversationOptions = {
  readonly sessions: Pick<SessionStore, "bot" | "lastConversation">;
  readonly queue: Pick<QueueStore, "sentWith" | "sentBy" | "lastMessage" | "answersOf" | "quotesOf" | "imagesOf">;
  readonly questionAnswers: Pick<QuestionAnswerStore, "wasSent">;
  readonly turnStops?: Pick<TurnStopStore, "find">;
  readonly programs: ReadonlyMap<string, Pick<TeamProgram, "conversations">>;
};

export type ReadConversation = (bot: number, position: string | null, direction: Direction) => Promise<ConversationPart | "notFound" | "agentNotConfigured">;

const longestText = 64 * 1024;
const longestPart = 512 * 1024;
const longestTitle = 300;

export const failedCallsIn = (entries: readonly Entry[]): readonly string[] => entries.flatMap((entry) => (entry.kind === "stepFailed" ? [entry.call] : []));

// From the newest to the oldest, so the text that is left out is never the last answer.
function withinLimit(entries: readonly PageEntry[]): readonly PageEntry[] {
  let left = longestPart;
  const fromTheNewest = entries.toReversed().map((entry) => {
    if (!("text" in entry)) return entry;
    const text = startOf(entry.text, Math.min(longestText, left));
    left -= new TextEncoder().encode(JSON.stringify(text)).length;
    return { ...entry, text, cutFrom: text.length < entry.text.length ? entry.text.length : null };
  });
  return fromTheNewest.toReversed();
}

export function numberOf({ text, atMilliseconds }: Extract<Entry, { kind: "reply" }>, answers: readonly SavedAnswer[]): number | null {
  const isSame = (answer: SavedAnswer) => answer.text === text.toWellFormed() && answer.sentAtMilliseconds <= atMilliseconds && atMilliseconds <= answer.savedAtMilliseconds;
  return answers.find(isSame)?.message ?? null;
}

// A position of the page has the one of the file and, for what this bot sent, a number: before it, the time where the part begins, and after it, the last message that was saved.
type Place = { readonly conversation: string; readonly position: string; readonly sent: number | null };

function placeIn(text: string | null): Place | null {
  const [, conversation = "", position = "", sent = ""] = /^(.+)\/([^/]+)@(\d{0,15})$/.exec(text ?? "") ?? [];
  return conversation ? { conversation, position, sent: sent ? Number(sent) : null } : null;
}

export const textOf = ({ conversation, position, sent }: Place): string => `${conversation}/${position}@${sent ?? ""}`;

// Each one goes before the first entry that is later than it.
function inOrder(entries: readonly PageEntry[], sent: readonly PageEntry[]): readonly PageEntry[] {
  const left = [...sent];
  const placed = entries.flatMap((entry) => {
    const next = left.findIndex(({ atMilliseconds }) => atMilliseconds >= entry.atMilliseconds);
    return [...left.splice(0, next === -1 ? left.length : next), entry];
  });
  return [...placed, ...left];
}

const viewOfSent = ({ message, text, atMilliseconds, to }: SentByBot): PageEntry => ({ kind: "sent", id: `sent/${message}`, atMilliseconds, text, cutFrom: null, message, to });

// What every reading of a conversation does: it finds the file, and puts together what the file and the database know.
export function createConversationReading({ sessions, queue, questionAnswers, turnStops, programs }: Omit<ConversationOptions, "queue"> & { readonly queue: Pick<QueueStore, "sentWith" | "answersOf" | "quotesOf" | "imagesOf"> }) {
  function answersIn(entries: readonly Entry[], bot: number): readonly SavedAnswer[] {
    const times = entries.filter(({ kind }) => kind === "reply").map(({ atMilliseconds }) => atMilliseconds);
    return times.length ? queue.answersOf(bot, { from: Math.min(...times), to: Math.max(...times) }) : [];
  }

  function viewOf(entry: Entry, bot: number, folder: string, answers: readonly SavedAnswer[]): readonly PageEntry[] {
    const { id, atMilliseconds } = entry;
    if (entry.kind === "began" || entry.kind === "notice" || entry.kind === "work" || entry.kind === "receipt" || entry.kind === "stepFailed") return [];
    if (entry.kind === "step") return [{ kind: "step", id, atMilliseconds, title: startOf(stepText(entry, folder), longestTitle), ...(entry.doing && { doing: entry.doing }), ...(entry.call && { call: entry.call }) }];
    if (entry.kind === "answered") return [{ kind: "answered", id, atMilliseconds, from: questionAnswers.wasSent(bot, entry.parts, atMilliseconds - longestWayOfAnswer, atMilliseconds) ? "page" : "terminal", parts: entry.parts }];
    if (entry.kind === "ended") {
      const stop = entry.how === "interrupted" ? (turnStops?.find(bot, atMilliseconds - longestWayOfStop, atMilliseconds) ?? null) : null;
      return [{ kind: "ended", id, atMilliseconds, how: entry.how, reason: entry.reason && startOf(entry.reason, longestTitle), ...(stop && { stoppedByUser: stop }) }];
    }
    if (entry.kind === "reply") return [{ kind: "reply", id, atMilliseconds, text: entry.text, cutFrom: null, message: numberOf(entry, answers) }];
    return receivedIn(entry.text, (marks) => queue.sentWith(bot, marks)).map(({ text, sent }, index) => {
      const common = { id: index ? `${id}/${index}` : id, atMilliseconds, text, cutFrom: null };
      if (!sent) return { kind: "typed", ...common };
      const { author, delivery, message, room, waitCancelledAtMilliseconds, reminder, ofCard } = sent;
      const state: StateOf = { state: sent.state, ...(waitCancelledAtMilliseconds !== undefined && { waitCancelledAtMilliseconds }) };
      if (room && sent.kind === "message") return { kind: "room", ...common, room: room.id, roomName: room.name, delivery, ...state };
      if (sent.kind === "goOn") return { kind: "message", ...common, author: { kind: "app" }, delivery, message: null, quote: null, ...state };
      return { kind: "message", ...common, author, delivery, message, quote: null, ...(reminder && { reminder }), ...(ofCard && { ofCard }), ...(entry.enteredTurn && { enteredTurn: true }), ...state };
    });
  }

  function withQuotesAndImages(entries: readonly PageEntry[]): readonly PageEntry[] {
    const numbers = entries.flatMap((entry) => (entry.kind === "message" && entry.message !== null ? [entry.message] : []));
    const quotes = queue.quotesOf(numbers);
    const images = queue.imagesOf(numbers);
    return entries.map((entry) => {
      if (entry.kind !== "message" || entry.message === null) return entry;
      return { ...entry, quote: quotes.get(entry.message) ?? null, ...images.get(entry.message) };
    });
  }

  return {
    // The conversation is null while the bot has none, or when its file isn't there.
    open: async (id: number) => {
      const bot = sessions.bot(id);
      if (!bot) return "notFound";
      const conversations = programs.get(bot.agent)?.conversations;
      if (!conversations) return "agentNotConfigured";
      const conversation = sessions.lastConversation(id);
      return { folder: bot.folder, conversations, conversation: conversation !== null && (await conversations.exists(bot.folder, conversation)) ? conversation : null };
    },

    shown: (entries: readonly Entry[], sent: readonly SentByBot[], bot: number): readonly PageEntry[] => {
      const folder = sessions.bot(bot)?.folder ?? "";
      const answers = answersIn(entries, bot);
      return withinLimit(inOrder(withQuotesAndImages(entries.flatMap((entry) => viewOf(entry, bot, folder, answers))), sent.map(viewOfSent)));
    },
  };
}

export function createConversation(options: ConversationOptions): ReadConversation {
  const { queue } = options;
  const { open, shown } = createConversationReading(options);

  // Read after the file, so what the bot sent before the last entry is already saved.
  function sentAround({ entries, hasNewer }: Page, bot: number, conversation: string, place: Place | null, direction: Direction): { readonly sent: readonly SentByBot[]; readonly begins: number | null; readonly last: number } {
    const begins = entries[0]?.atMilliseconds ?? (direction === "back" ? (place?.sent ?? null) : null);
    if (direction === "on" && place && place.sent !== null) {
      const end = entries.at(-1);
      const sent = queue.sentBy(bot, conversation, { since: { message: place.sent }, beforeMilliseconds: hasNewer && end ? end.atMilliseconds : null });
      return { sent, begins, last: hasNewer ? (sent.at(-1)?.message ?? place.sent) : queue.lastMessage() };
    }
    const sent = entries.length && begins !== null ? queue.sentBy(bot, conversation, { since: { atMilliseconds: begins }, beforeMilliseconds: place?.sent ?? null }) : [];
    return { sent, begins, last: queue.lastMessage() };
  }

  return async (id, position, direction) => {
    const opened = await open(id);
    if (typeof opened === "string") return opened;
    const { folder, conversations, conversation } = opened;
    if (conversation === null) return { entries: [], failedCalls: [], older: null, newer: null, hasNewer: false, startsAgain: position !== null };

    const place = placeIn(position);
    const known = place?.conversation === conversation ? place : null;
    const page = await conversations.readPage(folder, conversation, known?.position ?? null, direction);
    const { entries, older, newer, hasNewer, startsAgain } = page;
    const { sent, begins, last } = sentAround(page, id, conversation, startsAgain ? null : known, direction);
    return {
      entries: shown(entries, sent, id),
      failedCalls: failedCallsIn(entries),
      older: older && textOf({ conversation, position: older, sent: begins }),
      newer: textOf({ conversation, position: newer, sent: last }),
      hasNewer,
      startsAgain: startsAgain || (position !== null && known === null),
    };
  };
}
