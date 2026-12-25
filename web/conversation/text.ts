import type { ConversationAuthor, ConversationEntry, SentState } from "../../contract/conversation.ts";
import { shownQuoteText } from "../quote.ts";
import type { Conversation } from "./model.ts";

export type Said = { readonly kind: "said"; readonly id: string; readonly from: string; readonly state: string | null; readonly text: string; readonly cut: string | null; readonly atMilliseconds: number; readonly isReply: boolean; readonly message: number | null; readonly quote: string | null };
export type Steps = { readonly kind: "steps"; readonly id: string; readonly titles: { readonly id: string; readonly title: string }[] };
export type Shown = Said | Steps;

const endings = { interrupted: "The turn was interrupted.", failed: "The turn failed." } as const;

const stateNames: Readonly<Record<SentState, string | null>> = {
  waiting: "Waiting to be sent",
  sending: "Being sent",
  arrived: "Arrived",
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

type Spoken = Exclude<ConversationEntry, { readonly kind: "step" | "ended" }>;

function fromOf(entry: Spoken, botName: string): string {
  if (entry.kind === "room") return `Room ${entry.roomName}`;
  if (entry.kind === "message") return authorName(entry.author);
  return entry.kind === "reply" ? botName : "Typed in the terminal";
}

function saidOf(entry: Exclude<ConversationEntry, { readonly kind: "step" }>, botName: string): Said | null {
  const { id, atMilliseconds } = entry;
  const common = { kind: "said", id, atMilliseconds, state: null, cut: null, isReply: false, message: null, quote: null } as const;
  if (entry.kind === "ended") {
    if (entry.how === "complete") return null;
    return { ...common, from: "", text: entry.reason ? `${endings[entry.how]} ${entry.reason}` : endings[entry.how] };
  }
  const cut = entry.cutFrom === null ? null : `Only the start is shown: the whole text has ${entry.cutFrom.toLocaleString("en")} characters.`;
  const state = "state" in entry ? stateNames[entry.state] : null;
  return { ...common, from: fromOf(entry, botName), state, text: entry.text, cut, isReply: entry.kind === "reply", message: "message" in entry ? entry.message : null, quote: entry.kind === "message" && entry.quote ? shownQuoteText(entry.quote) : null };
}

export function shownOf(entries: readonly ConversationEntry[], botName: string): readonly Shown[] {
  const shown: Shown[] = [];
  for (const entry of entries) {
    if (entry.kind !== "step") {
      const said = saidOf(entry, botName);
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
