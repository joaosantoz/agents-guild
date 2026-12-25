import type { BotColor } from "../../contract/team.ts";

export type Theme = "light" | "dark";
export type Shade = { readonly name: string; readonly light: string; readonly dark: string };

// In the order of the choice. styles.css has the same values, and a test compares the two.
export const shades: Readonly<Record<BotColor, Shade>> = {
  red: { name: "Red", light: "#ec5b66", dark: "#f26d78" },
  orange: { name: "Orange", light: "#ee7a3a", dark: "#f58a4e" },
  yellow: { name: "Yellow", light: "#e5a52c", dark: "#efb747" },
  lime: { name: "Lime", light: "#9dbb3c", dark: "#b4cf56" },
  green: { name: "Green", light: "#47b56c", dark: "#62c784" },
  teal: { name: "Teal", light: "#30b3a9", dark: "#4cc6bc" },
  blue: { name: "Blue", light: "#5b90f5", dark: "#6f9fff" },
  violet: { name: "Violet", light: "#a37df0", dark: "#ae8bf6" },
  pink: { name: "Pink", light: "#ea78b0", dark: "#f28fc0" },
  brown: { name: "Brown", light: "#b08457", dark: "#bf946c" },
  chalk: { name: "Chalk", light: "#ddd6c7", dark: "#ece7dc" },
  stone: { name: "Stone", light: "#959ba7", dark: "#a3a8b3" },
};

// The first seven are in the order that the bots already had, so they keep their color.
const inTurn: readonly BotColor[] = ["red", "green", "yellow", "blue", "violet", "teal", "pink", "orange", "lime", "brown", "chalk", "stone"];

export const colorOfNumber = (bot: number): BotColor => inTurn[(bot - 1) % inTurn.length] ?? "red";

export const cssColorOf = (color: BotColor): string => `var(--bot-${color})`;
