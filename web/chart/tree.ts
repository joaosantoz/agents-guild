import type { BotView } from "../../contract/team.ts";
import type { BotRow } from "../list/bot-row.ts";

type Led = { readonly id: number; readonly lead: Pick<BotView["lead"], "bot" | "removed"> };
export type Branch<Bot extends Led> = { readonly bot: Bot; readonly below: readonly Branch<Bot>[] };

const botWidth = 84;
const gap = 16;
const mostInRow = 3;
const mostAtTop = 8;
const rowsAtTop = 4;

// First the bots that lead others. Each part keeps the order that it had.
export function chartOf<Bot extends Led>(bots: readonly Bot[]): readonly Branch<Bot>[] {
  const known = new Set(bots.map(({ id }) => id));
  const byLead = Map.groupBy(bots, ({ lead }) => (lead.bot !== null && known.has(lead.bot) ? lead.bot : null));
  const under = (lead: number | null): readonly Branch<Bot>[] => {
    const all = (byLead.get(lead) ?? []).map((bot) => ({ bot, below: under(bot.id) }));
    return [...all.filter(({ below }) => below.length), ...all.filter(({ below }) => !below.length)];
  };
  return under(null);
}

export const leadersIn = <Bot extends Led>(branches: readonly Branch<Bot>[]): readonly Branch<Bot>[] => branches.filter(({ below }) => below.length);
export const othersIn = <Bot extends Led>(branches: readonly Branch<Bot>[]): readonly Branch<Bot>[] => branches.filter(({ below }) => !below.length);

// The bots that lead nobody stand together, in this number of columns.
export function columnsOf(branches: readonly Branch<Led>[], isTop: boolean): number {
  const count = othersIn(branches).length;
  if (isTop) return count === branches.length ? Math.min(mostAtTop, count) : Math.ceil(count / rowsAtTop);
  return count > 4 ? mostInRow : Math.min(2, count);
}

// The width that the drawing needs, with the same measures as its styles.
export function widthOf(branches: readonly Branch<Led>[], isTop = true): number {
  const columns = columnsOf(branches, isTop);
  const parts = [...leadersIn(branches).map(({ below }) => Math.max(botWidth, widthOf(below, false))), ...(columns ? [columns * botWidth] : [])];
  return parts.reduce((sum, part) => sum + part, 0) + gap * Math.max(0, parts.length - 1);
}

// The bot itself and the ones below it can't lead it.
export function belowOf(bot: number, bots: readonly Led[]): ReadonlySet<number> {
  const found = new Set([bot]);
  for (const one of found) for (const { id, lead } of bots) if (lead.bot === one) found.add(id);
  return found;
}

// The bots that lost their lead, by its name, until somebody chooses again.
export const leftBy = <Bot extends Led>(bots: readonly Bot[]): ReadonlyMap<string, readonly Bot[]> => Map.groupBy(bots.filter(({ lead }) => lead.removed !== null), ({ lead }) => lead.removed ?? "");

export const leftText = (name: string, count: number): string => `${name} was removed. ${count === 1 ? "1 bot answers" : `${count} bots answer`} to you now.`;

export const jobText = ({ description }: Pick<BotView, "description">): string => description || "No job written";

// A bot that is on and has nothing to do has no word.
export function chartState({ mark, state, isStep }: Pick<BotRow, "mark" | "state" | "isStep">): string {
  if (mark === "asks") return "Needs you";
  if (mark === "problem") return "Has a problem";
  if (isStep || state === "In the background") return "Working";
  return state === "Stopped" || state === "New answer" ? "" : state;
}
