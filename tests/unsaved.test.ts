import assert from "node:assert/strict";
import test from "node:test";
import { unsaved, unsavedOfTeam } from "../web/unsaved-page.ts";
import { createUnsaved } from "../web/unsaved.ts";

test("a text stays with its hour until it is saved, thrown away or equal to the saved one", () => {
  let now = 10;
  const texts = createUnsaved<number>(() => now);
  texts.write("1", "mine", "old", 4);
  assert.deepEqual([texts.read("1"), texts.read("2")], [{ text: "mine", at: 10, seen: 4 }, null]);
  now = 20;
  texts.write("1", "mine too", "old", 4);
  assert.equal(texts.read("1")?.at, 20);
  texts.write("1", " old ", "old", 4);
  assert.equal(texts.read("1"), null);
  texts.write("1", "", "old", 4);
  assert.equal(texts.read("1")?.text, "");
  texts.forget("1");
  assert.equal(texts.read("1"), null);
});

test("a save takes away only the text that it sent", () => {
  const texts = createUnsaved<null>();
  texts.write("1", "newer", "old", null);
  texts.saved("1", "sent");
  assert.equal(texts.read("1")?.text, "newer");
  texts.saved("1", "newer");
  assert.equal(texts.read("1"), null);
});

test("another team doesn't get the texts of the one before", () => {
  unsavedOfTeam("a");
  unsaved.commands.write("1 1", "npm test", "", null);
  unsavedOfTeam("a");
  assert.equal(unsaved.commands.read("1 1")?.text, "npm test");
  unsavedOfTeam("b");
  assert.equal(unsaved.commands.read("1 1"), null);
});
