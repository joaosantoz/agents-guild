import type { Theme } from "../bots/colors.ts";

export const themeChoices = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof themeChoices)[number];
export const themeNames: Readonly<Record<ThemeChoice, string>> = { system: "System", light: "Light", dark: "Dark" };

export const themeKey = "agents-guild.theme";

export function storedTheme(storage: Pick<Storage, "getItem">): ThemeChoice {
  const saved = storage.getItem(themeKey);
  return themeChoices.find((choice) => choice === saved) ?? "system";
}

export const saveTheme = (choice: ThemeChoice, storage: Pick<Storage, "setItem">): void => storage.setItem(themeKey, choice);

export function themeOf(choice: ThemeChoice, isSystemDark: boolean): Theme {
  if (choice !== "system") return choice;
  return isSystemDark ? "dark" : "light";
}
