import type { CommandResultKind, ResultAction } from "../../contract/command.ts";

const results: readonly CommandResultKind[] = ["done", "not finished", "needs user"];

export function resultActionOf({ kind, card, run, result, text }: Readonly<Record<string, unknown>>): ResultAction | null {
  const known = results.find((one) => one === result);
  if (kind !== "giveResult" || !known || typeof card !== "string" || !Number.isSafeInteger(run) || Number(run) < 1 || typeof text !== "string") return null;
  return { kind, card, run: Number(run), result: known, text };
}
