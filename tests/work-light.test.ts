import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shades, type Theme } from "../web/bots/colors.ts";
import { isStoredLit, type LitPlace, saveLit, shareOf } from "../web/list/light.ts";

type Rgb = readonly number[];
const css = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const named = (name: string, theme: Theme): Rgb => rgb(new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`).exec(css)?.[theme === "light" ? 1 : 2] ?? assert.fail(name));
const mix = (over: Rgb, under: Rgb, part: number): Rgb => over.map((value, index) => value * part + (under[index] ?? 0) * (1 - part));
const luminance = (color: Rgb): number => {
  const [red = 0, green = 0, blue = 0] = color.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (one: Rgb, other: Rgb): number => {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((first, second) => first - second);
  return (light + 0.05) / (dark + 0.05);
};

test("the state of who works can be read over its light, in the 12 colors, light and dark", () => {
  for (const theme of ["light", "dark"] as const) {
    const of = (name: string) => named(name, theme);
    // Where each text is, and how strong the light is there: a text begins at the right of the figure, or below it.
    const places: readonly (readonly [LitPlace, Rgb, number])[] = [
      ["row", of("side"), 0.28],
      ["open", mix(of("inside"), of("side"), 0.7), 0.28],
      ["open", of("chosen"), 0.28],
      ["open", of("hover"), 0.19],
      ["stand", of("page"), 0.28],
    ];
    for (const [color, shade] of Object.entries(shades)) {
      const own = rgb(shade[theme]);
      for (const [place, under, strength] of places) {
        const text = mix(own, of("text"), shareOf(color as keyof typeof shades, theme, place) / 100);
        for (const breath of [0.45, 1]) assert.ok(contrast(text, mix(own, under, strength * breath)) >= 4.5, `${color} ${theme} ${place}`);
      }
    }
  }
});

test("the light is off until the user turns it on, and the choice stays", () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  assert.equal(isStoredLit(storage), false);
  saveLit(true, storage);
  assert.equal(isStoredLit(storage), true);
  saveLit(false, storage);
  assert.equal(isStoredLit(storage), false);
});
