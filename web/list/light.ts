import type { BotColor } from "../../contract/team.ts";
import type { Theme } from "../bots/colors.ts";

const key = "agents-guild.light-who-works";
export const isStoredLit = (storage: Pick<Storage, "getItem">): boolean => storage.getItem(key) === "yes";
export const saveLit = (isLit: boolean, storage: Pick<Storage, "setItem">): void => storage.setItem(key, isLit ? "yes" : "no");

export type LitPlace = "row" | "open" | "stand";
const shares: Readonly<Record<Theme, Readonly<Record<LitPlace, number>>>> = {
  light: { row: 42, open: 40, stand: 42 },
  dark: { row: 78, open: 38, stand: 72 },
};

// How much of the color of the bot is in the text of its state, in percent. The rest is the color of the text, so it can be read over the light, also in a row that is open or under the pointer. Chalk is lighter than the text itself.
export const shareOf = (color: BotColor, theme: Theme, place: LitPlace): number => (color === "chalk" && theme === "dark" ? 78 : shares[theme][place]);
