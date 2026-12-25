import type { CategoryView } from "../../contract/team.ts";
import type { Refusal } from "../team/requests.ts";

export const countText = ({ bots }: CategoryView): string => {
  if (!bots.length) return "no bots";
  return bots.length === 1 ? "1 bot" : `${bots.length} bots`;
};

export const removalText = ({ name, bots }: CategoryView): string => `Remove ${name}? ${bots.length === 1 ? "Its bot stays" : `Its ${bots.length} bots stay`}, without a category.`;

export const goneText = "This category doesn't exist anymore.";
export const notMadeText = "The changes after it weren't made.";
export const noConnection = "No connection. Nothing can be changed now.";

const texts: ReadonlyMap<string, string> = new Map([
  ["categories_changed", "The categories changed in another tab. Look at them and try again."],
  ["category_not_found", goneText],
]);

export const refusalText = ({ code, message }: Refusal): string => texts.get(code) ?? message;
