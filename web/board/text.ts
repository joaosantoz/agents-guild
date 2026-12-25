import { type CardAuthor, type CardChangeView, type CardPlace, closedQuestion } from "../../contract/board.ts";

export type Names = (bot: number) => string;

export const placeNames: Readonly<Record<CardPlace, string>> = { backlog: "Backlog", todo: "To do", doing: "Doing", done: "Done" };
export const fieldNames = { title: "Title", details: "Details", doneWhen: "Done when", priority: "Priority", cardKind: "Type" } as const;

export function authorName(author: CardAuthor, botName: Names): string {
  if (author.kind === "bot") return botName(author.bot);
  return author.kind === "user" ? "You" : "The app";
}

const placeName = (place: string | null) => placeNames[place as CardPlace] ?? "nowhere";
const quoted = (value: string | null) => (value === null ? "none" : `"${value}"`);
const botIn = (value: string | null, botName: Names) => (value === null ? "nobody" : botName(Number(value)));

function epicText(previous: string | null, value: string | null): string {
  if (previous === null) return `put it in the epic ${value}`;
  return value === null ? `took it out of the epic ${previous}` : `moved it from the epic ${previous} to ${value}`;
}

const actions: Readonly<Record<CardChangeView["field"], (change: CardChangeView, botName: Names) => string>> = {
  created: () => "created the card",
  title: ({ previous, value }) => `changed the title from ${quoted(previous)} to ${quoted(value)}`,
  details: () => "changed the details",
  done_when: () => 'changed "done when"',
  place: ({ previous, value }) => `moved it from ${placeName(previous)} to ${placeName(value)}`,
  order: ({ previous, value }) => `moved it from position ${previous} to ${value}`,
  fixed: ({ value }) => (value === "true" ? "fixed it in its place" : "let it move again"),
  priority: ({ previous, value }) => `changed the priority from ${previous ?? "none"} to ${value ?? "none"}`,
  kind: ({ previous, value }) => `changed the type from ${previous ?? "none"} to ${value ?? "none"}`,
  bot: ({ previous, value }, botName) => `changed the bot from ${botIn(previous, botName)} to ${botIn(value, botName)}`,
  approval: ({ value }) => (value === "yes" ? "approved it" : "took back the approval"),
  comment: () => "commented",
  removed: () => "removed it",
  epic: ({ previous, value }) => epicText(previous, value),
  run: () => "ended the run",
  check: ({ value }) => (value === null ? "removed the Check" : `saved the Check: ${value}`),
  epic_removed: ({ previous }) => `removed the epic ${previous}, and this card left it`,
};

export const changeAnchor = (source: CardChangeView["source"], id: number): string => `card-${source}-${id}`;

function runText({ value, reason, author, runBot = 0 }: CardChangeView, botName: Names): string {
  const bot = botName(runBot);
  if (value === "failed") return `The run of ${bot} failed`;
  if (value === "not finished" && author.kind === "app") return `The run of ${bot} ended without a result`;
  if (value !== "cancelled" && value !== "interrupted") return `${bot} gave a result: ${value}`;
  if (author.kind !== "user") return `The run of ${bot} was ${value}`;
  return reason === closedQuestion ? `You closed the question of ${bot}` : "You cancelled the run";
}

export const changeText = (change: CardChangeView, botName: Names): string => change.field === "run" ? runText(change, botName) : `${authorName(change.author, botName)} ${actions[change.field](change, botName)}`;
