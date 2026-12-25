import type { StartBotAction, StopAction } from "../../contract/command.ts";

export function startBotActionOf({ kind, bot }: Readonly<Record<string, unknown>>): StartBotAction | null {
  return kind === "startBot" && typeof bot === "string" ? { kind, bot } : null;
}

export function stopActionOf({ kind, bot, reason }: Readonly<Record<string, unknown>>): StopAction | null {
  return kind === "stopBot" && typeof bot === "string" && typeof reason === "string" ? { kind, bot, reason } : null;
}
