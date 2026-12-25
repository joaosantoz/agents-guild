import assert from "node:assert/strict";
import test from "node:test";
import type { CardAnswer } from "../contract/board.ts";
import { createBoardModel } from "../web/board/model.ts";
import { boardRequests } from "../web/board/requests.ts";
import type { Ask } from "../web/connection.ts";
import { beginsToWrite, createLastChoice, lastChoice } from "../web/last-choice.ts";
import { searchRequests } from "../web/search/requests.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function held() {
  const waiting: { readonly path: string; readonly answer: (body: object) => Promise<unknown> }[] = [];
  const ask: Ask = (path) =>
    new Promise((resolve) => {
      if (path.endsWith("/check")) resolve(Response.json({ check: null, place: { kind: "noBot" } }));
      else waiting.push({ path, answer: (body) => (resolve(Response.json(body)), settle()) });
    });
  const answer = (part: string, body: object) => (waiting.findLast(({ path }) => path.includes(part)) ?? assert.fail(`nobody asked for ${part}`)).answer(body);
  return { ask, answer };
}

const message = { text: "the river", isCut: false, target: { delivery: 1 } };

async function openedAfter(choose: () => void): Promise<boolean> {
  const { ask, answer } = held();
  const opened = lastChoice.wait(searchRequests(ask).message(1, 1, 7));
  choose();
  await answer("/messages/7", message);
  return (await opened) !== null;
}

test("a message of a quote or of the search opens when nothing else was chosen", async () => {
  assert.equal(await openedAfter(() => undefined), true);
});

test("a message that arrives after another choice opens nothing", async () => {
  assert.equal(await openedAfter(lastChoice.choose), false);
});

const card = { project: 1, number: 3, title: "card", details: "", doneWhen: "", place: "backlog", isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null } as const;
const answered: CardAnswer = { card, history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 };

function follows() {
  const choice = createLastChoice();
  const { ask, answer } = held();
  const model = createBoardModel(boardRequests(ask), () => "id", (value) => ({ value }));
  void model.show(1);
  choice.choose();
  void model.follow(1, 3, choice.hold());
  return { choice, model, arrives: (changed: CardAnswer = answered) => answer("/3", changed) };
}

test("a card of the Inbox, of the search or of a label opens when nothing else was chosen", async () => {
  const { model, arrives } = follows();
  await arrives();
  assert.equal(model.opened.value?.number, 3);
});

test("a card that arrives after another choice doesn't open, also when the board is read again", async () => {
  const { choice, model, arrives } = follows();
  choice.choose();
  await arrives();
  assert.equal(model.opened.value, null);
  void model.refresh();
  await settle();
  assert.equal(model.opened.value, null);
});

test("a card that another project left behind before it arrived doesn't open when the user comes back", async () => {
  const { choice, model, arrives } = follows();
  choice.choose();
  void model.show(2);
  void model.show(1);
  await arrives();
  assert.equal(model.opened.value, null);
});

test("a card that is already open follows its changes after another choice", async () => {
  const { choice, model, arrives } = follows();
  await arrives();
  choice.choose();
  void model.refresh();
  await arrives({ card: { ...card, title: "changed", version: 2 }, history: [], work: null, waitsFor: [], startedWaitingForIt: 0, nowMilliseconds: 1 });
  assert.equal(model.opened.value?.card.title, "changed");
});

test("a card that was open comes back with its project after another choice", async () => {
  const { choice, model, arrives } = follows();
  await arrives();
  choice.choose();
  void model.show(2);
  void model.show(1);
  await arrives();
  assert.equal(model.opened.value?.number, 3);
});

test("a card that was dropped doesn't stop the next one", async () => {
  const { choice, model, arrives } = follows();
  choice.choose();
  await arrives();
  void model.follow(1, 3, choice.hold());
  await arrives();
  assert.equal(model.opened.value?.number, 3);
});

const place = (selector: string) => ({ closest: (selectors: string) => selectors.split(", ").includes(selector) || null });

const begins = (type: string, target: object | null, key?: string, repeat = false) => beginsToWrite({ type, target, repeat, ...(key !== undefined && { key }) });

test("a key, a text or a press in a field or in a terminal begins to write, and Tab does it anywhere", () => {
  const [field, terminal, button] = [place("textarea"), place(".screen"), place("button")];
  assert.deepEqual([begins("keydown", field, "a"), begins("input", field), begins("pointerdown", field), begins("keydown", terminal, "Enter"), begins("keydown", button, "Tab")], [true, true, true, true, true]);
  assert.deepEqual([begins("keydown", field, "Shift"), begins("keydown", field, "Enter", true), begins("keydown", button, "Enter"), begins("pointerdown", button), begins("input", button), begins("keydown", null, "a")], [false, false, false, false, false, false]);
});

test("what arrives after the user began to write opens nothing and takes no focus, until the next choice", async () => {
  assert.equal(await openedAfter(lastChoice.write), false);
  assert.equal(lastChoice.canTakeFocus(), false);
  lastChoice.choose();
  assert.equal(lastChoice.canTakeFocus(), true);
  const { choice, model, arrives } = follows();
  await arrives();
  void model.show(2);
  void model.show(1, choice.hold());
  choice.write();
  await arrives();
  assert.equal(model.opened.value, null);
});
