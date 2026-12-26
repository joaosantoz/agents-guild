import assert from "node:assert/strict";
import test from "node:test";
import type { BoardListAnswer, CardLineView } from "../contract/board.ts";
import type { Sent } from "../web/board/requests.ts";
import { createSuggestions, suggested, tokenAt } from "../web/suggestions/model.ts";
import { placeOf, scrolledTo } from "../web/suggestions/place.ts";

const card = (number: number, title: string, place: CardLineView["place"] = "todo"): CardLineView => ({ project: 1, number, title, place, isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, work: null });
const project = { id: 1, cardPrefix: "WEB", rooms: [{ id: 1, name: "design" }, { id: 2, name: "release week" }] };
const cards = [card(1, "Fix the login page"), card(12, "Write the release notes"), card(2, "Release the login", "done")];
const written = (query: string, among: readonly CardLineView[] = cards, of = project) => suggested(query, among, of).map(({ written: text }) => text);
const listed = (lines: readonly CardLineView[]): Sent<BoardListAnswer> => ({ kind: "done", answer: { nowMilliseconds: 1, epics: [], lines, doneCount: 0, managers: [] } });
const field = (top: number) => ({ top, bottom: top + 80 });
const settle = () => new Promise((resolve) => setImmediate(resolve));

function world() {
  const reads: ((sent: Sent<BoardListAnswer>) => Promise<unknown>)[] = [];
  const model = createSuggestions(() => new Promise((resolve) => reads.push((sent) => (resolve(sent), settle()))), () => project, (value) => ({ value }));
  const type = (text: string) => model.look(text, text.length);
  const names = () => model.shown.value.items.map(({ written: text }) => text);
  const opened = async (text = "#login") => {
    type(text);
    await reads.at(-1)?.(listed(cards));
  };
  return { model, reads, type, names, opened };
}

test("# opens at the start of a word and takes the text up to the caret, with spaces", () => {
  assert.deepEqual(tokenAt("see #the login", 14), { start: 4, end: 14, query: "the login" });
  assert.deepEqual(tokenAt("see #the login", 8), { start: 4, end: 8, query: "the" });
  assert.deepEqual(tokenAt("#", 1), { start: 0, end: 1, query: "" });
  assert.deepEqual(tokenAt("a\n(#b", 5), { start: 3, end: 5, query: "b" });
  for (const text of ["no sign", "page.html#part", "# A heading", "## Heading", "#one\ntwo", `#${"a".repeat(101)}`]) assert.equal(tokenAt(text, text.length), null, text);
  assert.equal(tokenAt(`#${"a".repeat(100)}`, 101)?.query.length, 100);
});

test("a card is found by part of the title or by the key, and a room by its name", () => {
  assert.deepEqual(written("LOGIN"), ["WEB-1", "WEB-2"]);
  assert.deepEqual(written("web-12"), ["WEB-12"]);
  assert.deepEqual(written("release"), ["WEB-2", "WEB-12", "#release week"]);
  assert.deepEqual(written("nothing like it"), []);
});

test("the card with that number comes first, and a done card after the others", () => {
  const some = [card(3, "Support 12 bots"), card(120, "Other"), card(12, "Last"), card(4, "Login old", "done"), card(5, "Login new")];
  assert.deepEqual(written("12", some), ["WEB-12", "WEB-120", "WEB-3"]);
  assert.deepEqual(written("login", some), ["WEB-5", "WEB-4"]);
});

test("the whole key gives its card first, like the number, also a done one among many that begin the same", () => {
  const many = Array.from({ length: 30 }, (_, index) => card(30 - index, index === 29 ? "Done one" : "Same", index === 29 ? "done" : "todo"));
  for (const [query, first] of [["1", "WEB-1"], ["web-1", "WEB-1"], ["WEB-2", "WEB-2"], ["WEB-1", "WEB-1"]] as const) assert.equal(written(query, many)[0], first, query);
  assert.deepEqual(written("web-1", many), written("1", many));
  assert.deepEqual(written("web-1", [card(3, "Like web-1"), card(12, "Other", "done"), card(14, "Other")]), ["WEB-14", "WEB-12", "WEB-3"]);
});

test("the list is short, and cards don't hide the rooms", () => {
  const many = Array.from({ length: 20 }, (_, index) => card(index + 1, "Same"));
  const rooms = ["a", "b", "c", "d"].map((name, id) => ({ id, name }));
  assert.deepEqual(written("", many, { ...project, rooms }), ["WEB-1", "WEB-2", "WEB-3", "WEB-4", "WEB-5", "#a", "#b", "#c"]);
});

test("the arrows go around, and taking a line gives its key and the part that it replaces", async () => {
  const { model, names, opened } = world();
  await opened("see #login");
  assert.deepEqual(names(), ["WEB-1", "WEB-2"]);
  model.move(1);
  model.move(1);
  model.move(-1);
  assert.equal(model.shown.value.selected, 1);
  // Past each end.
  model.move(1);
  assert.equal(model.shown.value.selected, 0);
  model.move(-1);
  assert.equal(model.shown.value.selected, 1);
  assert.deepEqual(model.take(1), { start: 4, end: 10, text: "WEB-2" });
  assert.deepEqual(names(), []);
  assert.equal(model.take(0), null);
});

test("Esc closes the list until another # begins", async () => {
  const { model, type, names, opened } = world();
  await opened();
  model.close();
  assert.deepEqual(names(), []);
  type("#login p");
  assert.deepEqual(names(), []);
  type("#login p\n#login");
  assert.deepEqual(names(), ["WEB-1", "WEB-2"]);
  model.close();
  type("");
  type("#login");
  assert.deepEqual(names(), ["WEB-1", "WEB-2"]);
});

test("a room that was written doesn't open the list again", async () => {
  const { model, type, names, opened } = world();
  await opened("#release w");
  assert.equal(model.take(0)?.text, "#release week");
  type("#release week ");
  type("#release week");
  assert.deepEqual(names(), []);
});

test("the cards are read once for each #, and no line changes under the keys", async () => {
  const { reads, type, names } = world();
  type("#l");
  type("#lo");
  assert.deepEqual([reads.length, names()], [1, []]);
  await reads[0]?.(listed(cards));
  assert.deepEqual(names(), ["WEB-1", "WEB-2"]);
  type("#logi");
  assert.equal(reads.length, 1);
  type("");
  type("#login");
  type("");
  type("#login");
  assert.deepEqual([reads.length, names()], [2, ["WEB-1", "WEB-2"]]);
  await reads[1]?.(listed([card(9, "login first"), ...cards]));
  assert.deepEqual(names(), ["WEB-1", "WEB-2"]);
  type("#logi");
  assert.deepEqual(names(), ["WEB-9", "WEB-1", "WEB-2"]);
});

test("a list that arrives after the # is gone doesn't open", async () => {
  const { model, reads, type, names } = world();
  type("#login");
  model.hide();
  await reads[0]?.(listed(cards));
  assert.deepEqual(names(), []);
});

test("without an answer the rooms are still offered, with the reason", async () => {
  const { model, reads, type, names } = world();
  type("#release");
  await reads[0]?.({ kind: "noAnswer" });
  assert.deepEqual([names(), model.shown.value.problem], [["#release week"], "The cards can't be read now."]);
  type("#none");
  assert.deepEqual([names(), model.shown.value.problem], [[], "The cards can't be read now."]);
});

test("the cards already read stay in the list when a new reading fails", async () => {
  const { model, reads, type, names, opened } = world();
  await opened();
  type("");
  type("#login");
  await reads[1]?.({ kind: "noAnswer" });
  type("#logi");
  assert.deepEqual([names(), model.shown.value.problem], [["WEB-1", "WEB-2"], "The cards can't be read now."]);
});

test("the list opens below the field, and above it when it doesn't fit and there is more space there", () => {
  assert.deepEqual(placeOf(field(100), 800, 300, false), { isAbove: false, height: 276 });
  assert.deepEqual(placeOf(field(600), 800, 300, false), { isAbove: true, height: 276 });
  assert.deepEqual(placeOf(field(600), 800, 100, false), { isAbove: false, height: 112 });
  assert.deepEqual([placeOf(field(100), 300, 300, false), placeOf(field(150), 300, 300, false)], [{ isAbove: false, height: 112 }, { isAbove: true, height: 142 }]);
  assert.deepEqual(placeOf(field(632), 1000, 300, false), { isAbove: false, height: 276 });
  assert.equal(placeOf(field(-90), 5, 300, false).height, 7);
  assert.equal(placeOf(field(0), 80, 300, false).height, 0);
});

test("a list that opened above stays there when it gets shorter", () => {
  assert.equal(placeOf({ top: 600, bottom: 680 }, 800, 40, true).isAbove, true);
});

test("the list scrolls only as much as the chosen line needs", () => {
  const list = { top: 100, height: 200 };
  assert.deepEqual([40, 100, 150, 270, 400].map((top) => scrolledTo({ top, height: 30 }, list)), [40, 100, 100, 100, 230]);
});
