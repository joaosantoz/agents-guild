import assert from "node:assert/strict";
import { test } from "node:test";
import { forWhomText, partAfter, partsFor, withMessageChoice } from "../web/settings/parts.ts";
import { saveTheme, storedTheme, themeOf } from "../web/settings/theme.ts";
import { opensSettings, type Pressed } from "../web/search/shortcut.ts";

const inTerminal = (isApple: boolean) => ({ isApple, isInTerminal: true });

test("the theme follows the computer until the user chooses one, and a value that nobody knows is no choice", () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  assert.equal(storedTheme(storage), "system");
  saveTheme("dark", storage);
  assert.equal(storedTheme(storage), "dark");
  assert.equal(storedTheme({ getItem: () => "blue" }), "system");
  assert.deepEqual([themeOf("system", true), themeOf("system", false), themeOf("light", true), themeOf("dark", false)], ["dark", "light", "light", "dark"]);
});

test("the part of the messages needs a server that has the choice, and says whom it changes", () => {
  const orchard = { id: 1, name: "Orchard", cardPrefix: "ORC" };
  const garden = { id: 2, name: "Garden", cardPrefix: "GAR", sendsDuringWork: false };
  assert.deepEqual([partsFor([], false), partsFor([orchard], true), partsFor([orchard, garden], true)], [["appearance"], ["appearance", "browsers"], ["appearance", "messages", "browsers"]]);
  assert.deepEqual(withMessageChoice([orchard, garden]), [garden]);
  assert.deepEqual([forWhomText([garden]), forWhomText([garden, garden])], ["For everybody who opens the project Garden.", "For everybody who opens each project."]);
});

test("the arrows go around the parts, and another key does nothing", () => {
  const parts = ["appearance", "messages"] as const;
  assert.deepEqual(["ArrowDown", "ArrowUp", "ArrowRight", "End", "Home", "a"].map((key) => partAfter(parts, "messages", key)), ["appearance", "appearance", "appearance", "messages", "appearance", null]);
});

test("the comma opens the settings with the key of the system, and stays in the terminal outside a Mac", () => {
  const comma: Pressed = { key: ",", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false };
  assert.equal(opensSettings({ ...comma, metaKey: true }, inTerminal(true)), true);
  assert.equal(opensSettings({ ...comma, ctrlKey: true }, inTerminal(false)), false);
  assert.equal(opensSettings({ ...comma, ctrlKey: true }, { isApple: false, isInTerminal: false }), true);
  assert.equal(opensSettings(comma, { isApple: false, isInTerminal: false }), false);
});
