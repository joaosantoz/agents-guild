import type { AnsweredAction, CommandAnswer, CommandResultKind, ResultAction } from "../../contract/command.ts";
import { fromInput, inputRule } from "./input.ts";
import { guild } from "./path.ts";

export const resultUsage = `Usage:
  guild card result CARD --run RUN done "WHAT YOU DID"
  guild card result CARD --run RUN waiting "WHAT IT WAITS FOR, IN ONE SENTENCE"
  guild card result CARD --run RUN waiting "WHY IT WAITS" --card OTHER_CARD
  guild card result CARD --run RUN not-finished "WHAT IS MISSING, AND WHY"
  guild card result CARD --run RUN needs-user "YOUR QUESTION TO THE USER"
  guild card result CARD --run RUN RESULT < FILE
  guild card result CARD --run RUN done "WHAT YOU DID" --worktree FOLDER
  guild card answered CARD --run RUN

waiting is for a card that can't go on now although nothing failed, or whose first part is ready for a review.
It isn't a failure. The card stays in Doing until somebody starts it again. After 5 waits without a done, only the user can start it.
With --card, the app starts it again by itself when that other card is done.

answered is for a needs-user whose answer the user wrote to you in the conversation, and not in the card. The same work goes on.

Copy the command from the message of the app that started the card: it has the number of the run.
--worktree is only for a card whose message shows it.
Run it alone, and don't hide its output. The result counts when your turn ends.
${inputRule}
`;

const kinds: Readonly<Record<string, CommandResultKind>> = { done: "done", waiting: "waiting", "not-finished": "not finished", "needs-user": "needs user" };

const isRun = (run: string): boolean => /^[1-9]\d{0,14}$/.test(run);

export function answeredActionOf([command, card, option, run = "", ...others]: readonly string[]): AnsweredAction | null {
  return command === "answered" && card && option === "--run" && isRun(run) && !others.length ? { kind: "closeQuestion", card, run: Number(run) } : null;
}

export function resultActionOf(words: readonly string[]): ResultAction | null {
  const option = words.at(-2);
  const value = words.at(-1) ?? null;
  const hasOption = option === "--worktree" || option === "--card";
  const [command, card, runOption, run = "", kind = "", text, ...others] = hasOption ? words.slice(0, -2) : words;
  const result = Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  if (command !== "result" || !card || runOption !== "--run" || !isRun(run) || !result || others.length) return null;
  return { kind: "giveResult", card, run: Number(run), result, text: text ?? fromInput, worktree: option === "--worktree" ? value : null, waitsFor: option === "--card" ? value : null };
}

export function resultText({ receipt }: Extract<CommandAnswer, { readonly kind: "resultSaved" }>, words: readonly string[]): string {
  const asked = resultActionOf(words.slice(1));
  const howToGoOn = asked?.kind === "giveResult" && asked.result === "needs user" ? `\nIf the user answers in this conversation and not in the card, run this first, and then go on: ${guild} card answered ${asked.card} --run ${asked.run}` : "";
  return `The result is saved, and counts when your turn ends. Receipt: ${receipt}${howToGoOn}`;
}

export const answeredText = ({ card }: Extract<CommandAnswer, { readonly kind: "questionClosed" }>): string => `The question of ${card} is closed, and the same work goes on. When you finish, give the result.`;
