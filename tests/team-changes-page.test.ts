import assert from "node:assert/strict";
import test from "node:test";
import type { BotLookChange, CategoryChangeView } from "../contract/team.ts";
import { lookOf } from "../web/bots/choice.ts";
import { shades } from "../web/bots/colors.ts";
import { changeOfCategories, jobChange, leadChangeText, lookChange, moveOf, organizerText } from "../web/team/changes.ts";
import { conflictSince, conflictText, createDetails } from "../web/team/details.ts";
import type { BotDetails, Sent } from "../web/team/requests.ts";
import { createUndo } from "../web/team/undo.ts";

const at = new Date(2026, 11, 28, 14, 26).getTime();
const walter = { bot: 2, name: "Walter" };
const plain = (text: string | undefined): string | undefined => text?.replaceAll("\u00a0", " ");
const refused = (code: string): Sent<null> => ({ kind: "refused", refusal: { code, message: `the server says ${code}`, address: null } });
const done: Sent<null> = { kind: "done", answer: null };

test("the line of a job says who and when, and offers the text of before only when there was one", () => {
  const change = { id: 4, author: walter, before: "Reviews", atMilliseconds: at };
  const textOf = (before: string, bot: number, now = at) => {
    const shown = jobChange({ ...change, before }, bot, now);
    return [plain(shown.text), shown.before];
  };
  assert.deepEqual(textOf("Reviews", 1), ["Changed by Walter at 14:26.", "Reviews"]);
  assert.deepEqual(textOf("Reviews", 2, at + 86_400_000), ["Changed by Walter itself at 14:26 on Dec 28.", "Reviews"]);
  assert.deepEqual(textOf("", 1), ["Written by Walter at 14:26. It was empty before.", null]);
});

const lookText = (before: BotLookChange["before"], bot: number) => plain(lookChange({ id: 4, author: walter, before, atMilliseconds: at }, bot, at).text);

test("the line of a look has the class and the color of before, also the ones that the user had not chosen", () => {
  assert.equal(lookText({ class: "mage", color: "blue" }, 1), "Changed from Mage, blue, by Walter at 14:26.");
  assert.equal(lookText({ class: "mage", color: "blue" }, 2), "Changed from Mage, blue, by Walter itself at 14:26.");
  assert.equal(lookText({ class: null, color: null }, 1), `Changed from Apprentice, ${shades[lookOf(1, null).color].name.toLowerCase()}, by Walter at 14:26.`);
});

const leadText = (bot: number) => plain(leadChangeText({ id: 4, author: walter, before: 3, atMilliseconds: at }, bot, at).text);

test("the line of a lead says who changed it and when", () => {
  assert.deepEqual([leadText(1), leadText(2)], ["Walter changed who this bot answers to at 14:26.", "Walter itself changed who this bot answers to at 14:26."]);
});

test("a move is said in the profile of its bot, and the other changes in the dialog of their project", () => {
  const shared = { project: 1, author: walter, atMilliseconds: at };
  const moves: readonly CategoryChangeView[] = [{ ...shared, id: 1, kind: "moved", bot: 5, before: "Shop" }, { ...shared, id: 2, kind: "moved", bot: 6, before: null }];
  assert.deepEqual([5, 6, 7].map((bot) => plain(moveOf(moves, bot, at)?.text)), ["Moved from Shop by Walter at 14:26.", "Moved from no category by Walter at 14:26.", undefined]);
  const others: readonly CategoryChangeView[] = [{ ...shared, id: 3, kind: "created", name: "Shop" }, { ...shared, id: 3, kind: "renamed", name: "Store", before: "Shop" }, { ...shared, id: 3, kind: "ordered", before: ["Shop"] }];
  assert.deepEqual(others.map((one) => plain(changeOfCategories([...moves, one], 1, at)?.text)), ["Walter created Shop at 14:26.", "Walter renamed Shop to Store at 14:26.", "Walter changed the order at 14:26."]);
  assert.deepEqual([changeOfCategories(moves, 1, at), changeOfCategories(others, 2, at)], [null, null]);
});

test("the permission says what it reaches", () => {
  assert.deepEqual([organizerText(false, "Orchard"), organizerText(true, "Orchard")], ["It can't change the job, the look, the category or the lead of a bot, nor the notes of others.", "Only the bots, the categories and the notes of Orchard."]);
});

function undoing(answers: Sent<null>[], onWait = () => {}) {
  const sent: (readonly [number, number])[] = [];
  const state = { version: 3, isSlow: Promise.withResolvers<void>(), held: Promise.resolve() };
  const model = createUndo({
    send: async (change, version) => {
      sent.push([change, version]);
      await state.held;
      return answers.shift() ?? done;
    },
    version: () => state.version,
    lookAt: "the text",
    wait: async (milliseconds) => (milliseconds === 1000 ? state.isSlow.promise : onWait()),
    cell: (value) => ({ value }),
  });
  return { model, sent, state };
}

test("a second press waits until the page has the text of before, and then sends its version", async () => {
  const { model, sent, state } = undoing([], () => (state.version = 4));
  const first = model.undo(9);
  assert.equal(await model.undo(9), false);
  assert.equal(await first, true);
  await model.undo(8);
  assert.deepEqual(sent, [[9, 3], [8, 4]]);
});

test("the button is off only after a second, and again on with the answer", async () => {
  const { model, state } = undoing([refused("change_not_newest")]);
  const held = Promise.withResolvers<void>();
  state.held = held.promise;
  const first = model.undo(9);
  assert.equal(model.isSlow.value, false);
  state.isSlow.resolve();
  await new Promise(setImmediate);
  assert.equal(model.isSlow.value, true);
  held.resolve();
  assert.equal(await first, false);
  assert.deepEqual([model.isSlow.value, model.problem.value], [false, "the server says change_not_newest"]);
});

test("a lost answer of the undo asks to look at the text", async () => {
  const { model } = undoing([refused("no_answer")]);
  await model.undo(9);
  assert.equal(model.problem.value, "The server didn't answer. Look at the text before you try again.");
});

const changeOf = (id: number) => ({ id, author: walter, before: "", atMilliseconds: at });

function editing(answers: Sent<null>[]) {
  const sent: (readonly [BotDetails, string, number])[] = [];
  const state = { bot: { name: "Ant", description: "Old", descriptionVersion: 1, descriptionChange: null as ReturnType<typeof changeOf> | null } };
  const details = createDetails({
    bot: () => state.bot,
    send: async ({ name, description }, after, version) => {
      sent.push([{ name, description }, after.description, version]);
      return answers.shift() ?? done;
    },
    wait: async () => {},
  });
  const change = (description: string, id: number | null) => (state.bot = { ...state.bot, description, descriptionVersion: state.bot.descriptionVersion + 1, descriptionChange: id === null ? null : changeOf(id) });
  return { details, sent, change };
}

test("a text that changed meanwhile is shown, and only the next save goes over that one", async () => {
  const { details, sent, change } = editing([refused("description_changed"), refused("description_changed")]);
  change("By Walter", 5);
  assert.deepEqual(await details.save({ name: "Bay", description: "Mine" }), { kind: "conflict", conflict: { text: "By Walter", author: "Walter", isNameSaved: true } });
  change("In another tab", null);
  assert.deepEqual(await details.save({ name: "Bay", description: "Mine" }), { kind: "conflict", conflict: { text: "In another tab", author: null, isNameSaved: false } });
  assert.deepEqual(await details.save({ name: "Bay", description: "Mine" }), done);
  assert.deepEqual(sent, [[{ name: "Ant", description: "Old" }, "Mine", 1], [{ name: "Bay", description: "By Walter" }, "Mine", 2], [{ name: "Bay", description: "In another tab" }, "Mine", 3]]);
});

test("a text that was already saved without an answer is saved, not changed by another tab", async () => {
  const { details, change } = editing([refused("description_changed")]);
  change("Mine", null);
  assert.equal((await details.save({ name: "Ant", description: "Mine" })).kind, "done");
});

test("a change that was there when the dialog opened isn't told as a new one", async () => {
  const state = { version: 2 };
  const details = createDetails({
    bot: () => ({ name: "Ant", description: "x", descriptionVersion: state.version, descriptionChange: changeOf(5) }),
    send: async () => refused("description_changed"),
    wait: async () => void (state.version = 3),
  });
  assert.deepEqual(await details.save({ name: "Ant", description: "Mine" }), { kind: "conflict", conflict: { text: "x", author: null, isNameSaved: false } });
});

test("a text that waited in a closed window is told as changed only when it isn't the one that was seen", () => {
  const seen = { descriptionVersion: 1, descriptionChange: null };
  const present = (descriptionVersion: number, change: number | null) => ({ name: "Ant", description: "Now", descriptionVersion, descriptionChange: change === null ? null : changeOf(change) });
  assert.equal(conflictSince(seen, present(1, null), "Mine"), null);
  assert.deepEqual(conflictSince(seen, present(2, 5), "Mine"), { text: "Now", author: changeOf(5).author.name, isNameSaved: false });
  assert.equal(conflictSince(seen, present(2, 5), "Now"), null);
  assert.equal(conflictSince({ descriptionVersion: 2, descriptionChange: changeOf(5) }, present(3, 5), "Mine")?.author, null);
});

test("without the present text the dialog says only what the server said", async () => {
  const { details } = editing([refused("description_changed")]);
  assert.deepEqual(await details.save({ name: "Ant", description: "Mine" }), { kind: "refused", message: "the server says description_changed" });
});

test("the message of a conflict says who changed the text and if the name is saved", () => {
  assert.equal(conflictText({ text: "", author: "Walter", isNameSaved: false }), "Walter changed this text while you were writing. Yours isn't saved yet.");
  assert.equal(conflictText({ text: "", author: null, isNameSaved: true }), "This text changed in another tab. Yours isn't saved yet. The name is saved.");
});
