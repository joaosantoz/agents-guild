import { approvalTakenWhileWaiting, botChangedWhileWaiting, type CardAuthor, type CardChangeView, type CardPlace, closedQuestion, leftBeforeCheck, type RemovedBot, startedAgain } from "../../contract/board.ts";
import { mostCheckFailures } from "../../contract/checks.ts";

export type Names = (bot: number) => string;

export function namesWith(removed: readonly RemovedBot[], botName: Names): Names {
  const names = new Map(removed.map(({ id, name }) => [id, `${name} (removed)`]));
  return (bot) => names.get(bot) ?? botName(bot);
}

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

const approvalTexts: Readonly<Record<string, string>> = { yes: "approved it", recorded: "recorded an approval of the user", waits: "recorded an approval that waits for the user" };

const actions: Readonly<Record<CardChangeView["field"], (change: CardChangeView, botName: Names) => string>> = {
  created: () => "created the card",
  title: ({ previous, value }) => `changed the title from ${quoted(previous)} to ${quoted(value)}`,
  details: () => "changed the details",
  done_when: () => 'changed "done when"',
  place: ({ previous, value }) => `moved it from ${placeName(previous)} to ${placeName(value)}`,
  // A line that came from a file has no positions.
  order: ({ previous, value }) => (value === null ? "changed its place in the column" : `moved it from position ${previous} to ${value}`),
  fixed: ({ value }) => (value === "true" ? "fixed it in its place" : "let it move again"),
  priority: ({ previous, value }) => `changed the priority from ${previous ?? "none"} to ${value ?? "none"}`,
  kind: ({ previous, value }) => `changed the type from ${previous ?? "none"} to ${value ?? "none"}`,
  bot: ({ previous, value }, botName) => `changed the bot from ${botIn(previous, botName)} to ${botIn(value, botName)}`,
  approval: ({ value }) => approvalTexts[value ?? ""] ?? "took back the approval",
  comment: () => "commented",
  removed: () => "removed it",
  epic: ({ previous, value }) => epicText(previous, value),
  run: () => "ended the run",
  check: ({ value }) => (value === null ? "removed the Check" : `saved the Check: ${value}`),
  check_run: () => "ended the Check",
  wait: ({ previous, value }) => (value === null ? `stopped it from waiting for ${previous}` : `made it wait for ${value}`),
  done_confirmation: () => "confirmed that it is done",
  // The link and who reviews come after it.
  pull_request: ({ value }) => String(value),
  epic_removed: ({ previous }) => `removed the epic ${previous}, and this card left it`,
};

export const lastCommentOf = (history: readonly CardChangeView[]): CardChangeView | null => history.findLast(({ field }) => field === "comment") ?? null;

export const changeAnchor = (source: CardChangeView["source"], id: number): string => `card-${source}-${id}`;

function runText({ value, reason, author, runBot = 0 }: CardChangeView, botName: Names): string {
  const bot = botName(runBot);
  if (value === "failed") return `The run of ${bot} failed`;
  if (value === "not finished" && author.kind === "app") return `The run of ${bot} ended without a result`;
  if (value !== "cancelled" && value !== "interrupted") return `${bot} gave a result: ${value}`;
  if (author.kind !== "user") return `The run of ${bot} was ${value}`;
  const closed: Readonly<Record<string, string>> = { [closedQuestion]: `You closed the question of ${bot}`, [leftBeforeCheck]: `You took it out of Doing before the Check of ${bot} passed`, [startedAgain]: "You started it again", [botChangedWhileWaiting]: `It no longer waits for ${bot}, because you gave it to another bot`, [approvalTakenWhileWaiting]: "It no longer waits, because you took back the approval" };
  return closed[reason ?? ""] ?? "You cancelled the run";
}

// The text of the bot is told apart from a reason of the app. What the line already says isn't repeated.
export function reasonOf({ field, value, author, reason }: CardChangeView): { readonly isOfBot: boolean; readonly text: string } | null {
  if (!reason) return null;
  if (field !== "run") return { isOfBot: false, text: reason };
  if (author.kind === "bot") return { isOfBot: true, text: reason };
  return author.kind === "app" && value !== "not finished" ? { isOfBot: false, text: reason } : null;
}

export const reviewerText = ({ reviewer }: CardChangeView, botName: Names): string => (reviewer === undefined ? "" : `, for ${botName(reviewer)} to review`);

function checkText({ previous, value }: CardChangeView): string {
  if (value === "failed") return previous === null ? "The Check failed" : `The Check failed, ${previous} of ${mostCheckFailures}`;
  const texts: Readonly<Record<string, string>> = { passed: "The Check passed", cut: "The Check was interrupted", stopped: "You stopped the Check", "did not run": "The Check didn't run" };
  return texts[value ?? ""] ?? "The Check ended";
}

export function changeText(change: CardChangeView, botName: Names): string {
  if (change.field === "run") return `${runText(change, botName)}${change.startedBy === undefined ? "" : ` · Started by ${botName(change.startedBy)}`}`;
  return change.field === "check_run" ? checkText(change) : `${authorName(change.author, botName)} ${actions[change.field](change, botName)}`;
}
