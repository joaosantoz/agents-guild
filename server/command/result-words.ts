import type { CommandAnswer, CommandResultKind, ResultAction } from "../../contract/command.ts";
import { inputRule, isFromInput } from "./input.ts";

export const resultUsage = `Usage:
  guild card result CARD --run RUN done "WHAT YOU DID"
  guild card result CARD --run RUN waiting "WHAT IT WAITS FOR, IN ONE SENTENCE"
  guild card result CARD --run RUN waiting "WHY IT WAITS" --card OTHER_CARD
  guild card result CARD --run RUN not-finished "WHAT IS MISSING, AND WHY"
  guild card result CARD --run RUN needs-user "YOUR QUESTION TO THE USER"
  guild card result CARD --run RUN RESULT < FILE
  guild card result CARD --run RUN done "WHAT YOU DID" --worktree FOLDER

waiting is for a card that can't go on now although nothing failed, or whose first part is ready for a review.
It isn't a failure. The card stays in Doing until somebody starts it again. After 5 waits without a done, only the user can start it.
With --card, the app starts it again by itself when that other card is done.

Copy the command from the message of the app that started the card: it has the number of the run.
--worktree is only for a card whose message shows it.
Run it alone, and don't hide its output. The result counts when your turn ends.
${inputRule}
`;

const kinds: Readonly<Record<string, CommandResultKind>> = { done: "done", waiting: "waiting", "not-finished": "not finished", "needs-user": "needs user" };

export type AskedResult = { readonly action: ResultAction; readonly fieldFromInput: "text" | null };

export function resultActionOf(words: readonly string[]): AskedResult | null {
  const option = words.at(-2);
  const value = words.at(-1) ?? null;
  const hasOption = option === "--worktree" || option === "--card";
  const [command, card, runOption, run = "", kind = "", text, ...others] = hasOption ? words.slice(0, -2) : words;
  const result = Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  if (command !== "result" || !card || runOption !== "--run" || !/^[1-9]\d{0,14}$/.test(run) || !result || others.length) return null;
  return { action: { kind: "giveResult", card, run: Number(run), result, text: text ?? "", worktree: option === "--worktree" ? value : null, waitsFor: option === "--card" ? value : null }, fieldFromInput: isFromInput(text) ? "text" : null };
}

export const resultText = ({ receipt }: Extract<CommandAnswer, { readonly kind: "resultSaved" }>): string => `The result is saved, and counts when your turn ends. Receipt: ${receipt}`;
