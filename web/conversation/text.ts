import type { ConversationAuthor, ConversationEntry } from "../../contract/conversation.ts";
import type { ShownFile } from "../../contract/attached-files.ts";
import type { ShownImage } from "../../contract/images.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import { cancelledWait } from "../limits/text.ts";
import { dayText } from "../list/time.ts";
import { type Between, cutText, markOf, receivedOf, sentOf, stateNames } from "./between.ts";
import { type Past, pastOf } from "../questions/text.ts";
import type { Conversation } from "./model.ts";
import { reminderSign } from "../reminders/text.ts";
import type { CardMessage } from "../../contract/work.ts";
import { cardSign } from "./of-card.ts";
import { enteredText } from "./during-work.ts";
import type { SignText } from "./signs.ts";
import { stoppedText } from "./stop.ts";

export type Said = { readonly kind: "said"; readonly id: string; readonly by: "user" | "self" | "other"; readonly from: string; readonly state: string | null; readonly note: string | null; readonly text: string; readonly cut: string | null; readonly atMilliseconds: number; readonly isFromBot: boolean; readonly message: number | null; readonly quote: ShownQuote | null; readonly images: readonly ShownImage[]; readonly files: readonly ShownFile[] };
export type Steps = { readonly kind: "steps"; readonly id: string; readonly titles: { readonly id: string; readonly title: string }[] };
export type Answered = { readonly kind: "answered"; readonly id: string; readonly atMilliseconds: number; readonly past: Past };
// A reminder that the bot set for itself. It is no message of the user, so it comes closed, as the ones between bots.
export type Reminded = { readonly kind: "reminder"; readonly id: string; readonly delivery: number; readonly atMilliseconds: number; readonly sign: SignText; readonly text: string; readonly states: readonly string[] };
// A card that started, and the other texts that the app wrote for one, closed too.
export type Started = { readonly kind: "started"; readonly id: string; readonly delivery: number; readonly atMilliseconds: number; readonly card: CardMessage; readonly text: string; readonly cut: string | null; readonly states: readonly string[] };
export type OfCard = Omit<Reminded, "kind"> & { readonly kind: "ofCard" };
export type Shown = Said | Steps | Between | Answered | Reminded | OfCard | Started;

const endings = { interrupted: "The turn was interrupted.", failed: "The turn failed." } as const;

function authorName(author: ConversationAuthor): string {
  if (author.kind === "bot") return author.name;
  return author.kind === "user" ? "You" : "The app";
}

type Spoken = Exclude<ConversationEntry, { readonly kind: "step" | "ended" | "sent" | "answered" }>;

function fromOf(entry: Spoken, botName: string): string {
  if (entry.kind === "room") return `Room ${entry.roomName}`;
  if (entry.kind === "message") return authorName(entry.author);
  return entry.kind === "reply" ? botName : "Typed in the terminal";
}

function byOf(entry: Spoken): Said["by"] {
  if (entry.kind === "reply") return "self";
  return entry.kind === "typed" || (entry.kind === "message" && entry.author.kind === "user") ? "user" : "other";
}

// The card that stopped with it is one of the project of the bot.
function endingOf({ how, reason, stoppedByUser }: Extract<ConversationEntry, { readonly kind: "ended" }>, botName: string, cardPrefix: string): string | null {
  if (how === "complete") return null;
  if (stoppedByUser) return stoppedByUser.card === null ? stoppedText(botName) : `${stoppedText(botName)} ${cardPrefix}-${stoppedByUser.card} stopped too, and only you start it again.`;
  return reason ? `${endings[how]} ${reason}` : endings[how];
}

const enteredOf = (entry: ConversationEntry): string | null => (entry.kind === "message" && entry.author.kind === "user" && entry.enteredTurn ? enteredText : null);

function saidOf(entry: Exclude<ConversationEntry, { readonly kind: "step" | "sent" | "answered" }>, botName: string, now: number, cardPrefix: string): Said | Between | Reminded | OfCard | Started | null {
  const { id, atMilliseconds } = entry;
  const common = { kind: "said", id, atMilliseconds, state: null, note: null, cut: null, isFromBot: false, message: null, quote: null, images: [], files: [] } as const;
  if (entry.kind === "ended") {
    const text = endingOf(entry, botName, cardPrefix);
    return text === null ? null : { ...common, by: "other", from: "", text };
  }
  const cut = cutText(entry.cutFrom);
  const cancelledAt = "state" in entry ? entry.waitCancelledAtMilliseconds : undefined;
  const { state, note } = cancelledAt === undefined ? { state: "state" in entry ? (stateNames[entry.state] ?? enteredOf(entry)) : null, note: null } : cancelledWait(cancelledAt, botName, now);
  if (entry.kind === "message" && entry.reminder) {
    return { kind: "reminder", id, delivery: entry.delivery, atMilliseconds, sign: reminderSign(entry.reminder, botName, markOf(entry), atMilliseconds, now), text: entry.reminder.text, states: [note].filter((one) => one !== null) };
  }
  if (entry.kind === "message" && entry.ofCard?.part === "card") {
    return { kind: "started", id, delivery: entry.delivery, atMilliseconds, card: entry.ofCard, text: entry.text, cut, states: [state, note].filter((one) => one !== null) };
  }
  if (entry.kind === "message" && entry.ofCard) {
    return { kind: "ofCard", id, delivery: entry.delivery, atMilliseconds, sign: cardSign(entry.ofCard, cardPrefix, markOf(entry)), text: entry.text, states: [cut, note].filter((one) => one !== null) };
  }
  if (entry.kind === "message" && entry.author.kind === "bot") {
    const { delivery, author, message, quote, text } = entry;
    return receivedOf({ id, atMilliseconds, text, cut, states: [state, note].filter((one) => one !== null), marks: [markOf(entry)], message, quote, delivery, author });
  }
  return { ...common, note, by: byOf(entry), from: fromOf(entry, botName), state, text: entry.text, cut, isFromBot: entry.kind === "reply", message: "message" in entry ? entry.message : null, quote: entry.kind === "message" ? entry.quote : null, images: entry.kind === "message" ? (entry.images ?? []) : [], files: entry.kind === "message" ? (entry.files ?? []) : [] };
}

export function shownOf(entries: readonly ConversationEntry[], botName: string, now: number, cardPrefix = ""): readonly Shown[] {
  const shown: Shown[] = [];
  for (const entry of entries) {
    if (entry.kind === "answered") {
      const { id, atMilliseconds, from, parts } = entry;
      shown.push({ kind: "answered", id, atMilliseconds, past: pastOf(from, parts, atMilliseconds, now) });
      continue;
    }
    if (entry.kind === "sent") {
      shown.push(sentOf(entry, now));
      continue;
    }
    if (entry.kind !== "step") {
      const said = saidOf(entry, botName, now, cardPrefix);
      if (said) shown.push(said);
      continue;
    }
    const step = { id: entry.id, title: entry.title };
    const last = shown.at(-1);
    if (last?.kind === "steps") last.titles.push(step);
    else shown.push({ kind: "steps", id: entry.id, titles: [step] });
  }
  return shown;
}

export function emptyText({ isLoaded, entries, newer, older, problem }: Conversation): string | null {
  if (!isLoaded) return "Reading the conversation…";
  if (entries.length || problem) return null;
  if (newer === null) return "This bot has no conversation to show.";
  return older === null ? "The conversation is empty." : "Nothing to show in the last part. Ask for what came before.";
}

export const notReadText = "This part of the conversation couldn't be read.";

export type Line = { readonly entry: Shown; readonly day: string | null; readonly isFirstNew: boolean; readonly isSameWriter: boolean };

// Steps have no time of their own, so the day changes at the next text.
export function linesOf(entries: readonly Shown[], firstNew: string | null, now: number): readonly Line[] {
  let day: string | null = null;
  let writer: string | null = null;
  return entries.map((entry) => {
    const own = entry.kind === "steps" ? day : dayText(entry.atMilliseconds, now);
    const isNewDay = own !== day;
    const by = entry.kind === "said" ? `${entry.by} ${entry.from}` : "self";
    const isBetween = entry.kind !== "said" && entry.kind !== "steps";
    const isSameWriter = !isBetween && !isNewDay && writer !== null && by.split(" ")[0] === writer.split(" ")[0] && (by === writer || by.startsWith("self"));
    day = own;
    writer = isBetween ? null : by;
    return { entry, day: isNewDay ? own : null, isFirstNew: entry.id === firstNew, isSameWriter };
  });
}
