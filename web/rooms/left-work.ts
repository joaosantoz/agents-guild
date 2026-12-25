import type { RoomMessageView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";

export type LeftWork = { readonly bot: number; readonly name: string; readonly running: RoomMessageView["leftWork"]; readonly isLastText: boolean };

// Nothing runs when it isn't known. A removed bot has no line, because its conversation can't be opened.
export function leftWorkOf({ author, leftWork, isLastContinuation }: Pick<RoomMessageView, "author" | "leftWork" | "isLastContinuation">, bots: readonly BotView[], areAgentsLive: boolean): LeftWork | null {
  const bot = author.kind === "bot" && (leftWork.length || isLastContinuation) ? bots.find(({ id }) => id === author.bot) : undefined;
  if (!bot) return null;
  const open = new Set(areAgentsLive && bot.state.kind !== "off" && bot.background.kind === "known" ? bot.background.keys : []);
  return { bot: bot.id, name: bot.name, running: leftWork.filter(({ key }) => open.has(key)), isLastText: isLastContinuation };
}
