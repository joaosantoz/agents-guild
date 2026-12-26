import type { ConversationAuthor, ConversationEntry, SentState } from "../../contract/conversation.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import { cancelledWait } from "../limits/text.ts";
import { dayText } from "../list/time.ts";
import type { Conversation } from "./model.ts";

// `otherBot` wrote the text in the conversation of this one, so its files are in another folder.
export type Said = { readonly kind: "said"; readonly id: string; readonly by: "user" | "self" | "other"; readonly from: string; readonly state: string | null; readonly note: string | null; readonly text: string; readonly cut: string | null; readonly atMilliseconds: number; readonly isReply: boolean; readonly isFromBot: boolean; readonly otherBot: number | null; readonly message: number | null; readonly quote: ShownQuote | null };
export type Steps = { readonly kind: "steps"; readonly id: string; readonly titles: { readonly id: string; readonly title: string }[] };
export type Shown = Said | Steps;

const endings = { interrupted: "The turn was interrupted.", failed: "The turn failed." } as const;

const stateNames: Readonly<Record<SentState, string | null>> = {
  waiting: "Waiting to be sent",
  sending: "Being sent",
  arrived: null,
  unconfirmed: "Not confirmed",
  finished: null,
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
};

function authorName(author: ConversationAuthor): string {
  if (author.kind === "bot") return author.name;
  return author.kind === "user" ? "You" : "The app";
}

type Spoken = Exclude<ConversationEntry, { readonly kind: "step" | "ended" | "sent" }>;

function fromOf(entry: Spoken, botName: string): string {
  if (entry.kind === "room") return `Room ${entry.roomName}`;
  if (entry.kind === "message") return authorName(entry.author);
  return entry.kind === "reply" ? botName : "Typed in the terminal";
}

function byOf(entry: Spoken): Said["by"] {
  if (entry.kind === "reply") return "self";
  return entry.kind === "typed" || (entry.kind === "message" && entry.author.kind === "user") ? "user" : "other";
}

function saidOf(entry: Exclude<ConversationEntry, { readonly kind: "step" | "sent" }>, botName: string, now: number): Said | null {
  const { id, atMilliseconds } = entry;
  const common = { kind: "said", id, atMilliseconds, state: null, note: null, cut: null, isReply: false, isFromBot: false, otherBot: null, message: null, quote: null } as const;
  if (entry.kind === "ended") {
    if (entry.how === "complete") return null;
    return { ...common, by: "other", from: "", text: entry.reason ? `${endings[entry.how]} ${entry.reason}` : endings[entry.how] };
  }
  const cut = entry.cutFrom === null ? null : `Only the start is shown: the whole text has ${entry.cutFrom.toLocaleString("en")} characters.`;
  const cancelledAt = "state" in entry ? entry.waitCancelledAtMilliseconds : undefined;
  const { state, note } = cancelledAt === undefined ? { state: "state" in entry ? stateNames[entry.state] : null, note: null } : cancelledWait(cancelledAt, botName, now);
  return { ...common, note, by: byOf(entry), from: fromOf(entry, botName), state, text: entry.text, cut, isReply: entry.kind === "reply", isFromBot: entry.kind === "reply" || (entry.kind === "message" && entry.author.kind === "bot"), otherBot: entry.kind === "message" && entry.author.kind === "bot" ? entry.author.bot : null, message: "message" in entry ? entry.message : null, quote: entry.kind === "message" ? entry.quote : null };
}

export function shownOf(entries: readonly ConversationEntry[], botName: string, now: number): readonly Shown[] {
  const shown: Shown[] = [];
  for (const entry of entries) {
    if (entry.kind === "sent") continue;
    if (entry.kind !== "step") {
      const said = saidOf(entry, botName, now);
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

export type Line = { readonly entry: Shown; readonly day: string | null; readonly isFirstNew: boolean; readonly isSameWriter: boolean };

// Steps have no time of their own, so the day changes at the next text.
export function linesOf(entries: readonly Shown[], firstNew: string | null, now: number): readonly Line[] {
  let day: string | null = null;
  let writer: string | null = null;
  return entries.map((entry) => {
    const own = entry.kind === "said" ? dayText(entry.atMilliseconds, now) : day;
    const isNewDay = own !== day;
    const by = entry.kind === "said" ? `${entry.by} ${entry.from}` : "self";
    const isSameWriter = !isNewDay && writer !== null && by.split(" ")[0] === writer.split(" ")[0] && (by === writer || by.startsWith("self"));
    day = own;
    writer = by;
    return { entry, day: isNewDay ? own : null, isFirstNew: entry.id === firstNew, isSameWriter };
  });
}
