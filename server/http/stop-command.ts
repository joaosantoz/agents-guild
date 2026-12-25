import type { StopAction } from "../../contract/command.ts";

export function stopActionOf({ kind, bot, reason }: Readonly<Record<string, unknown>>): StopAction | null {
  return kind === "stopBot" && typeof bot === "string" && typeof reason === "string" ? { kind, bot, reason } : null;
}
