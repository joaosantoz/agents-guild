import type { StartAction } from "../../contract/command.ts";

const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function startActionOf({ kind, card, version, check }: Readonly<Record<string, unknown>>): StartAction | null {
  if (kind !== "startCard" || typeof card !== "string" || !isNumber(version) || (check !== null && !isNumber(check))) return null;
  return { kind, card, version, check };
}
