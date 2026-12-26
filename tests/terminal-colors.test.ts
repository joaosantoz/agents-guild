import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const styles = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const panel = /\n\n\.terminal \{([^}]*)\}/.exec(styles)?.[1] ?? assert.fail();

function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const part = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((first, second) => first - second);
  return (light + 0.05) / (dark + 0.05);
}

function shadeOf(name: string, theme: "light" | "dark"): string {
  const [, light, dark] = new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`).exec(styles) ?? assert.fail(name);
  return (theme === "light" ? light : dark) ?? assert.fail(name);
}

test("the panel of a terminal is black in both themes, so it always uses the colors of the dark one", () => {
  assert.match(panel, /color-scheme: dark;/);
  assert.match(panel, /background: #000;/);
  assert.match(styles, /^:root,\n\.terminal,\n\.atCorner \{\n  --page: light-dark/m);
  // The Inbox at the corner of the terminals is over the same black.
  assert.match(styles, /\n\.atCorner \{[^}]*color-scheme: dark;[^}]*color: var\(--text\);/);
});

test("every text color of the dark theme can be read on the black panel", () => {
  assert.deepEqual(["text", "quiet"].filter((name) => contrast(shadeOf(name, "dark"), "#000000") < 4.5), []);
});

test("text can be read on every shade, and quiet text on all but the one of a pressed button", () => {
  const shades = ["page", "panel", "float", "control", "hover", "on", "side", "inside", "bubble", "chosen"];
  for (const theme of ["light", "dark"] as const) {
    const unreadable = (name: string) => shades.filter((shade) => contrast(shadeOf(name, theme), shadeOf(shade, theme)) < 4.5);
    assert.deepEqual(unreadable("text"), []);
    assert.deepEqual(unreadable("quiet"), theme === "dark" ? ["on"] : []);
  }
});

test("the dark theme is soft to read: a gray page, and text that isn't near white", () => {
  assert.ok(contrast(shadeOf("page", "dark"), "#000000") > 1.15);
  assert.ok(contrast(shadeOf("text", "dark"), shadeOf("page", "dark")) < 13);
});

const partsOf = (color: string) => [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));

function faded(color: string, under: string, opacity: number): string {
  const below = partsOf(under);
  return `#${partsOf(color).map((part, index) => Math.round(part * opacity + (below[index] ?? 0) * (1 - opacity)).toString(16).padStart(2, "0")).join("")}`;
}

const contrastIn = (text: string, shade: string, under: string, opacity: number) => contrast(...([text, shade].map((name) => faded(shadeOf(name, "dark"), shadeOf(under, "dark"), opacity)) as [string, string]));
// The list and the old conversations have quiet text. A control has only its own text.
const isQuiet = (name: string) => name.startsWith(".isLost") || name.startsWith(".olds");

test("in the dark theme, what is turned off and what lost the connection can still be read", () => {
  const rules = Array.from(styles.matchAll(/^:where\(\[data-theme="dark"\]\) (\S[^{]*) \{\n {2}opacity: ([\d.]+);/gm), ([, name = "", opacity]) => ({ name, opacity: Number(opacity) }));
  assert.equal(rules.length, 7);
  assert.deepEqual(rules.filter(({ name, opacity }) => (isQuiet(name) ? contrastIn("quiet", "chosen", "side", opacity) : contrastIn("text", "control", "panel", opacity)) < 4.5), []);
});

test("only the theme that the root says changes a color, so the choice of the user reaches every rule", () => {
  const files = readFileSync(new URL("../web/files/files.css", import.meta.url), "utf8");
  assert.doesNotMatch(styles + files, /prefers-color-scheme/);
  for (const theme of ["light", "dark"]) assert.ok(styles.includes(`:root[data-theme="${theme}"] {\n  color-scheme: ${theme};\n}`));
});

test("the text of an empty field is the quiet one wherever the dark colors are, and not the gray of the browser", () => {
  assert.match(styles, /\n:where\(\[data-theme="dark"\]\) ::placeholder \{\n {2}color: var\(--quiet\);/);
  assert.match(styles, /\n\.terminal ::placeholder \{\n {2}color: var\(--quiet\);/);
});

test("the dark text of a message can be read on the color of every bot, in both themes", () => {
  const [, text = assert.fail()] = /--on-bot: (#\w{6});/.exec(styles) ?? [];
  const bots = Array.from(styles.matchAll(/^ {2}--(bot-[a-z]+): light-dark/gm), ([, name]) => name ?? assert.fail());
  assert.equal(bots.length, 12);
  assert.deepEqual(bots.flatMap((name) => (["light", "dark"] as const).filter((theme) => contrast(text, shadeOf(name, theme)) < 4.5).map((theme) => `${name} ${theme}`)), []);
});

test("every shade is declared in one place, and only a bot has a color of its own", () => {
  const rest = styles.replace(/:root,\n\.terminal,\n\.atCorner \{[^}]*\}/, "");
  assert.deepEqual(rest.match(/#[0-9a-f]{3,8}\b|light-dark/g), ["#000", "#000"]);
  for (const [color] of styles.replaceAll(/^ {2}--bot-[a-z]+:.*$/gm, "").matchAll(/#[0-9a-f]{6}/g)) {
    const parts = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
    assert.ok(Math.max(...parts) - Math.min(...parts) <= 6, color);
  }
});

test("every shade that a rule uses is declared", () => {
  const declared = new Set(Array.from(styles.matchAll(/^ {2}--(\w+):/gm), ([, name]) => name));
  const used = new Set(Array.from(styles.matchAll(/var\(--(\w+)\)/g), ([, name]) => name));
  // The page gives these two to an element: the color of its bot and the size of a picture.
  assert.deepEqual([...used].filter((name) => !declared.has(name)).toSorted(), ["bot", "size"]);
  assert.deepEqual([...declared].filter((name) => !used.has(name)), []);
});
