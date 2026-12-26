import type { BotView } from "../../contract/team.ts";
import type { BotRow } from "./bot-row.ts";

const mostPinned = 3;
// With one project its name says nothing.
export const fullText = (project: string | null): string => `3 bots ${project === null ? "" : `of ${project} `}are pinned. Unpin one first.`;

type Pinned = Pick<BotView, "id" | "project" | "pinnedAtMilliseconds">;

const isPinned = ({ pinnedAtMilliseconds }: Pinned): boolean => pinnedAtMilliseconds !== undefined;

export const pinnedOf = <Bot extends Pinned>(bots: readonly Bot[]): readonly Bot[] => bots.filter(isPinned).toSorted((one, other) => (one.pinnedAtMilliseconds ?? 0) - (other.pinnedAtMilliseconds ?? 0));

export const notPinnedOf = <Bot extends Pinned>(bots: readonly Bot[]): readonly Bot[] => bots.filter((bot) => !isPinned(bot));

export type Pin = { readonly action: "pin" | "unpin"; readonly text: string; readonly isFull: boolean };

// The limit is of each project, as in the server.
export function pinOf(bot: Pinned, bots: readonly Pinned[]): Pin {
  if (isPinned(bot)) return { action: "unpin", text: "Unpin", isFull: false };
  return { action: "pin", text: "Pin to the top", isFull: pinnedOf(bots).filter(({ project }) => project === bot.project).length >= mostPinned };
}

// One or two have more space. With more than one project there can be more than three, in rows of three.
export const shapeOf = (count: number): { readonly columns: number; readonly most: string; readonly figure: number } => (count < mostPinned ? { columns: count, most: "132px", figure: 88 } : { columns: mostPinned, most: "1fr", figure: 64 });

// Below the figure there is no space for each step of a turn.
export const pinState = ({ isStep, state }: Pick<BotRow, "isStep" | "state">): string => (isStep ? "Working" : state);
