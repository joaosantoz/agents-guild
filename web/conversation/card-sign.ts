import type { SentState } from "../../contract/conversation.ts";
import type { CardMessage } from "../../contract/work.ts";
import { problemsOf, type SignText } from "./signs.ts";

export const cardKey = ({ number }: Pick<CardMessage, "number">, prefix: string): string => `${prefix ? `${prefix}-` : ""}${number}`;

// In the place of the text that the app wrote for the bot.
export const cardName = (card: CardMessage, prefix: string): string => `${cardKey(card, prefix)}${card.isRemoved ? " (removed)" : ""}: ${card.title}`;

function wordsOf({ part, startedBy, title }: CardMessage): { readonly before: string; readonly after: string; readonly title: string } {
  if (part === "reminder") return { before: "The app asked for the result of", after: "", title: "" };
  if (part === "check") return { before: "The Check of", after: " failed", title: "" };
  if (startedBy.kind === "app") return { before: "", after: " started again:", title };
  return { before: `${startedBy.kind === "bot" ? startedBy.name : "You"} started`, after: ":", title };
}

// A text that the app wrote for a card. The user reads which card it is, and opens the line to read what the bot received.
export function cardSign(card: CardMessage, prefix: string, state: SentState): SignText {
  const { before, after, title } = wordsOf(card);
  const { isRemoved } = card;
  return { lead: before, card: { key: cardKey(card, prefix), isRemoved, after: `${isRemoved ? " (removed)" : ""}${after}`, title }, others: [], problems: problemsOf(state), wait: state === "waiting" ? "Waiting" : null };
}
