import assert from "node:assert/strict";
import test from "node:test";
import type { CategoriesAnswer, ProjectCategoriesView } from "../contract/team.ts";
import { categoryOf, moved, partsOf, saveParts, stillThere, storedParts } from "../web/categories/groups.ts";
import { createCategoriesModel, sendTo } from "../web/categories/model.ts";
import { countText, removalText } from "../web/categories/text.ts";
import type { Sent } from "../web/team/requests.ts";

const pages = { id: 1, name: "Pages", bots: [3, 1] };
const shop = { id: 2, name: "Shop", bots: [] };
const review = { id: 3, name: "Review", bots: [4] };
const bots = [1, 2, 3, 4].map((id) => ({ id }));
const partsIn = (...given: Parameters<typeof partsOf>) => partsOf(...given).map(({ id, name, bots: own }) => [id, name, own.map((bot) => bot.id)]);

test("the bots are in the order of the categories, keep their own order, and the ones without a category come last", () => {
  assert.deepEqual(partsIn(bots, [review, shop, pages]), [[3, "Review", [4]], [1, "Pages", [1, 3]], [0, "No category", [2]]]);
  assert.deepEqual(partsIn([{ id: 1 }], [pages]), [[1, "Pages", [1]]]);
  assert.equal(categoryOf([pages, shop], 3), pages);
  assert.equal(categoryOf([pages, shop], 2), null);
});

test("without a bot in a category the list has no heading, also with empty categories", () => {
  assert.deepEqual([partsIn(bots, []), partsIn(bots, [shop])], [[[0, null, [1, 2, 3, 4]]], [[0, null, [1, 2, 3, 4]]]]);
});

test("what is closed stays closed for each project, and a removed category leaves what is saved", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  assert.equal(storedParts(storage).size, 0);
  saveParts(new Set(["7/1", "7/0", "8/0"]), storage);
  assert.deepEqual([...storedParts(storage)], ["7/1", "7/0", "8/0"]);
  assert.deepEqual([...stillThere(new Set(["7/1", "7/9", "7/0", "8/0"]), [{ project: 7, version: 1, categories: [pages] }])], ["7/1", "7/0"]);
});

test("a category goes one place up or down, and stops at the ends", () => {
  const all = [pages, shop, review];
  assert.deepEqual([moved(all, 2, -1), moved(all, 2, 1), moved(all, 1, -1), moved(all, 3, 1), moved(all, 9, 1)], [[2, 1, 3], [1, 3, 2], null, null, null]);
});

test("the texts count the bots", () => {
  assert.deepEqual([pages, review, shop].map(countText), ["2 bots", "1 bot", "no bots"]);
  assert.deepEqual([pages, review].map(removalText), ["Remove Pages? Its 2 bots stay, without a category.", "Remove Review? Its bot stays, without a category."]);
});

function world() {
  const sent: { readonly path: string; readonly body: object }[] = [];
  const state = { view: { project: 7, version: 4, categories: [pages, shop] } as ProjectCategoriesView, waits: [] as number[], onWait: () => {} };
  const answers: ((answer: Sent<CategoriesAnswer>) => void)[] = [];
  const slow = Promise.withResolvers<void>();
  const model = createCategoriesModel({
    send: (path, body) => {
      sent.push({ path, body });
      return new Promise((resolve) => void answers.push(resolve));
    },
    view: () => state.view,
    wait: async (milliseconds) => {
      state.waits.push(milliseconds);
      if (milliseconds === 1000) await (state.waits.filter((one) => one === 1000).length === 1 ? slow.promise : new Promise(() => {}));
      else state.onWait();
    },
    cell: (value) => ({ value }),
  });
  const answer = (version: number) => answers.shift()?.({ kind: "done", answer: { version } });
  const refuse = (code: string) => answers.shift()?.({ kind: "refused", refusal: { code, message: `the server says ${code}`, address: null } });
  return { model, state, sent, answer, refuse, slow };
}

test("a second change waits for the first, and the next one has the version of the answer", async () => {
  const { model, state, sent, answer } = world();
  const first = model.create("Review");
  assert.equal(model.isBusy(), true);
  assert.equal(await model.remove(2), false);
  state.onWait = () => (state.view = { ...state.view, version: 5 });
  answer(5);
  assert.equal(await first, true);
  assert.deepEqual([model.isBusy(), state.view.version], [false, 5]);
  const next = model.choose(3, null);
  answer(5);
  await next;
  assert.deepEqual(sent, [{ path: "projects/7/categories", body: { name: "Review", version: 4 } }, { path: "bots/3/category", body: { category: null, version: 5 } }]);
});

test("a state that doesn't arrive doesn't lock the page, and the version of the answer is still used", async () => {
  const { model, sent, state, answer } = world();
  const first = model.order(1, [2, 1]);
  answer(9);
  assert.equal(await first, true);
  // It gives the state two seconds to arrive, in short pauses.
  assert.equal(state.waits.filter((milliseconds) => milliseconds === 50).length, 40);
  void model.rename(1, "Site");
  assert.deepEqual(sent.map(({ body }) => (body as { readonly version: number }).version), [4, 9]);
});

test("a refusal is said at what caused it, isn't tried again, and leaves with the next change", async () => {
  const { model, sent, refuse } = world();
  const first = model.rename(1, "Shop");
  refuse("category_name_taken");
  assert.equal(await first, false);
  assert.deepEqual(model.problem.value, { at: "category 1", text: "the server says category_name_taken" });
  const second = model.choose(3, 2);
  assert.equal(model.problem.value, null);
  refuse("categories_changed");
  await second;
  assert.deepEqual(model.problem.value, { at: "bot 3", text: "The categories changed in another tab. Look at them and try again." });
  assert.equal(sent.length, 2);
});

const choicesOf = (sent: readonly { readonly path: string; readonly body: object }[]) => sent.map(({ path, body }) => [path, (body as { readonly category: number | null }).category, (body as { readonly version: number }).version]);
const turn = () => new Promise(setImmediate);

test("the categories of the bots wait for their turn, and only the last choice of each bot is sent", async () => {
  const { model, state, sent, answer } = world();
  const first = model.choose(3, 2);
  await model.choose(4, 1);
  await model.choose(1, null);
  await model.choose(4, 2);
  assert.deepEqual([3, 4, 1].map(model.shownOf), [2, 2, null]);
  assert.equal(sent.length, 1);
  answer(5);
  await turn();
  answer(6);
  await turn();
  state.onWait = () => (state.view = { project: 7, version: 7, categories: [{ ...pages, bots: [] }, { ...shop, bots: [3, 4] }] });
  answer(7);
  await first;
  assert.deepEqual(choicesOf(sent), [["bots/3/category", 2, 4], ["bots/1/category", null, 5], ["bots/4/category", 2, 6]]);
  assert.deepEqual([[3, 4, 1].map(model.shownOf), model.isBusy()], [[2, 2, null], false]);
});

test("a choice waits for a change of another kind, and its answer doesn't wait for the choice", async () => {
  const { model, state, sent, answer } = world();
  state.onWait = () => (state.view = { ...state.view, version: 5 });
  const first = model.create("Review");
  await model.choose(3, 2);
  answer(5);
  assert.equal(await first, true);
  assert.deepEqual([sent.length, model.isBusy()], [2, true]);
});

test("after a refusal the choices that wait aren't sent, go back, and the text says so", async () => {
  const { model, sent, refuse } = world();
  const first = model.choose(3, 2);
  await model.choose(1, null);
  refuse("categories_changed");
  await first;
  assert.deepEqual([[3, 1].map(model.shownOf), sent.length, model.isBusy()], [[1, 1], 1, false]);
  assert.deepEqual(model.problem.value, { at: "bot 3", text: "The categories changed in another tab. Look at them and try again. The changes after it weren't made." });
});

test("after a refusal what goes back does so at once, and what was saved stays while its state arrives", async () => {
  const { model, state, answer, refuse } = world();
  const seen: (number | null)[][] = [];
  state.onWait = () => {
    seen.push([3, 1, 4].map(model.shownOf));
    state.view = { project: 7, version: 5, categories: [{ ...pages, bots: [1] }, { ...shop, bots: [3] }] };
  };
  const first = model.choose(3, 2);
  await model.choose(1, null);
  await model.choose(4, 2);
  answer(5);
  await turn();
  refuse("categories_changed");
  await first;
  assert.deepEqual(seen, [[2, 1, null]]);
});

test("only a request that takes a second says that it is slow", async () => {
  const { model, answer, slow } = world();
  const first = model.create("Review");
  assert.equal(model.isSlow.value, false);
  slow.resolve();
  await new Promise(setImmediate);
  assert.equal(model.isSlow.value, true);
  answer(4);
  await first;
  assert.equal(model.isSlow.value, false);
});

test("the second of a request that ended doesn't say that the next one is slow", async () => {
  const { model, answer, slow } = world();
  const first = model.create("Review");
  answer(4);
  await first;
  const next = model.create("Shop two");
  slow.resolve();
  await turn();
  assert.deepEqual([model.isBusy(), model.isSlow.value], [true, false]);
  answer(4);
  await next;
});

test("the undo shares the version, waits for its turn, and says at itself that the answer was lost", async () => {
  const { model, state, sent, answer, refuse } = world();
  const first = model.undo(8);
  assert.equal(await model.create("Review"), false);
  assert.equal(await model.undo(8), false);
  state.onWait = () => (state.view = { ...state.view, version: 5 });
  answer(5);
  assert.equal(await first, true);
  const second = model.undo(7);
  refuse("no_answer");
  assert.equal(await second, false);
  assert.deepEqual(sent, [{ path: "changes/8/undo", body: { version: 4 } }, { path: "changes/7/undo", body: { version: 5 } }]);
  assert.deepEqual(model.problem.value, { at: "undo", text: "The server didn't answer. Look at the categories before you try again." });
});

test("an answer without a body gives the next version", async () => {
  const send = sendTo(async () => new Response(null, { status: 204 }));
  assert.deepEqual(await send("changes/8/undo", { version: 4 }), { kind: "done", answer: { version: 5 } });
});
