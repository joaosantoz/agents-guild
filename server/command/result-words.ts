import type { CommandAnswer, CommandResultKind, ResultAction } from "../../contract/command.ts";

export const resultUsage = `Usage:
  team card result CARD --run RUN done "WHAT YOU DID"
  team card result CARD --run RUN not-finished "WHAT IS MISSING, AND WHY"
  team card result CARD --run RUN needs-user "YOUR QUESTION TO THE USER"
  team card result CARD --run RUN RESULT < FILE

Copy the command from the message of the app that started the card: it has the number of the run.
Run it alone, and don't hide its output. The result counts when your turn ends.
`;

const kinds: Readonly<Record<string, CommandResultKind>> = { done: "done", "not-finished": "not finished", "needs-user": "needs user" };

export type AskedResult = { readonly action: ResultAction; readonly fieldFromInput: "text" | null };

export function resultActionOf([command, card, option, run = "", kind = "", text, ...others]: readonly string[]): AskedResult | null {
  const result = Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  if (command !== "result" || !card || option !== "--run" || !/^[1-9]\d{0,14}$/.test(run) || !result || others.length) return null;
  return { action: { kind: "giveResult", card, run: Number(run), result, text: text ?? "" }, fieldFromInput: text === undefined ? "text" : null };
}

export const resultText = ({ receipt }: Extract<CommandAnswer, { readonly kind: "resultSaved" }>): string => `The result is saved, and counts when your turn ends. Receipt: ${receipt}`;
