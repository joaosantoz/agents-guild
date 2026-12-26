import type { SentState } from "../../contract/conversation.ts";
import type { CardMessage } from "../../contract/work.ts";
import { problemsOf, type SignText } from "./signs.ts";

export const cardKey = ({ number }: Pick<CardMessage, "number">, prefix: string): string => `${prefix ? `${prefix}-` : ""}${number}`;

// In the place of the text that the app wrote for the bot.
export const cardName = (card: CardMessage, prefix: string): string => `${cardKey(card, prefix)}${card.isRemoved ? " (removed)" : ""}: ${card.title}`;

export function startedText({ startedBy }: CardMessage): string {
  if (startedBy.kind === "app") return "Started again by the app";
  return `${startedBy.kind === "bot" ? startedBy.name : "You"} started it`;
}

export function startedLabel(card: CardMessage, prefix: string, time: string): string {
  const { startedBy } = card;
  const how = startedBy.kind === "app" ? "started again by the app" : `started by ${startedBy.kind === "bot" ? startedBy.name : "you"}`;
  return `Card ${cardKey(card, prefix)}, ${how} at ${time}`;
}

// The other texts that the app writes for a card are one line, which opens to what the bot received.
export function cardSign(card: CardMessage, prefix: string, state: SentState): SignText {
  const isCheck = card.part === "check";
  const { isRemoved } = card;
  return {
    lead: isCheck ? "The Check of" : "The app asked for the result of",
    card: { key: cardKey(card, prefix), isRemoved, after: `${isRemoved ? " (removed)" : ""}${isCheck ? " failed" : ""}` },
    others: [],
    problems: problemsOf(state),
    wait: state === "waiting" ? "Waiting" : null,
  };
}
