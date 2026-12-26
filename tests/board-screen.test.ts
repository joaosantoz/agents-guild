import assert from "node:assert/strict";
import test from "node:test";
import type { CardLineView } from "../contract/board.ts";
import { everything, filtered, isFiltering, typedText, withPresentEpic } from "../web/board/filter.ts";
import { mentioned, segments } from "../web/board/mentions.ts";
import { dropped, neighbour, stepped } from "../web/board/moves.ts";

const line = (number: number, place: CardLineView["place"], changes: Partial<CardLineView> = {}): CardLineView => ({ project: 1, number, title: `card ${number}`, place, isFixed: false, priority: null, kind: null, bot: null, createdBy: null, ideaOf: null, epic: null, version: 1, approval: null, work: null, ...changes });
const lines = [line(1, "todo"), line(2, "todo"), line(3, "todo", { bot: 7, priority: "high", title: "Fix Login" }), line(4, "doing"), line(5, "done"), line(6, "done")];
const columnTodo = (before: number | null) => ({ place: "todo", before });
const step = (number: number, direction: "up" | "down" | "left" | "right") => stepped(lines, lines, number, direction);
const found = (changes: object) => filtered(lines, { ...everything, ...changes }, "WEB").map(({ number }) => number);
const keys = (text: string) => mentioned([text], ["WEB", "A.B"]);

test("a card goes up, down and to the next column", () => {
  assert.deepEqual([step(2, "up"), step(1, "down"), step(2, "down")], [columnTodo(1), columnTodo(3), columnTodo(null)]);
  assert.deepEqual([step(1, "up"), step(3, "down"), step(6, "up"), step(5, "down")], [null, null, null, null]);
  assert.deepEqual([step(1, "right"), step(1, "left"), step(5, "right")], [{ place: "doing", before: null }, { place: "backlog", before: null }, null]);
});

test("with a filter, a card passes the next card that is shown, with the hidden ones above it", () => {
  const shown = [lines[0], lines[2]] as CardLineView[];
  assert.deepEqual([stepped(lines, shown, 1, "down"), stepped(lines, shown, 3, "up")], [columnTodo(null), columnTodo(1)]);
});

test("a drop that changes nothing asks for nothing, and Done has no order", () => {
  assert.deepEqual([dropped(lines, 3, "todo", 1), dropped(lines, 1, "doing", 4), dropped(lines, 1, "done", 5)], [columnTodo(1), { place: "doing", before: 4 }, { place: "done", before: null }]);
  assert.deepEqual([dropped(lines, 2, "todo", 2), dropped(lines, 2, "todo", 3), dropped(lines, 3, "todo", null), dropped(lines, 6, "done", 5), dropped(lines, 9, "todo", null)], [null, null, null, null, null]);
});

test("the arrows go to the card beside, over an empty column", () => {
  assert.deepEqual([neighbour(lines, 1, "down"), neighbour(lines, 1, "up"), neighbour(lines, 3, "right"), neighbour(lines, 4, "right"), neighbour(lines, 4, "left"), neighbour(lines, 1, "left")], [2, null, 4, 5, 1, null]);
});

test("the filter looks at the title or key, the bot and the priority", () => {
  assert.deepEqual([found({ text: " login " }), found({ text: "web-4" }), found({ bot: 7 }), found({ priority: "high" })], [[3], [4], [3], [3]]);
  assert.deepEqual([found({ bot: "none" }), found({}), isFiltering(everything), isFiltering({ ...everything, bot: "none" })], [[1, 2, 4, 5, 6], [1, 2, 3, 4, 5, 6], false, true]);
});

test("the filter ignores accents in both sides", () => {
  const cards = [line(1, "todo", { title: "Mostrar o preço na lista" }), line(2, "todo", { title: "PRECO final" }), line(3, "todo", { title: "press" })];
  const titled = (text: string) => filtered(cards, { ...everything, text }, "WEB").map(({ number }) => number);
  assert.deepEqual([titled("preco"), titled("preço"), titled("PREC\u0327O"), titled("web-3")], [[1, 2], [1, 2], [1, 2], [3]]);
});

test("the filter of an epic works with the others, and leaves with its epic", () => {
  const cards = [line(1, "todo", { epic: 5, bot: 7 }), line(2, "todo", { epic: 5 }), line(3, "todo")];
  const foundIn = (changes: object) => filtered(cards, { ...everything, ...changes }, "WEB").map(({ number }) => number);
  assert.deepEqual([foundIn({ epic: 5 }), foundIn({ epic: 5, bot: 7 }), foundIn({ epic: "none" }), isFiltering({ ...everything, epic: "none" })], [[1, 2], [1], [3], true]);
  const epics = [{ id: 5, name: "Invoices", cardCount: 2, doneCount: 0 }];
  const chosen = (epic: number | "none", present: typeof epics) => withPresentEpic({ ...everything, bot: 7, epic }, present);
  assert.deepEqual([chosen(5, epics).epic, chosen("none", epics).epic, chosen(6, epics), chosen("none", [])], [5, "none", { ...everything, bot: 7 }, { ...everything, bot: 7 }]);
});

test("a key of a project is found in a text, and not in code or links", () => {
  assert.deepEqual(keys("see WEB-1, (WEB-2) and A.B-3."), ["WEB-1", "WEB-2", "A.B-3"]);
  assert.deepEqual(keys("`WEB-1` ```\nWEB-2\n``` https://x.test/WEB-3 [WEB-4](u) www.x.test/?WEB-5 XWEB-6 WEB-7a WEB-0 web-8 AXB-9 src/WEB-10"), []);
  assert.deepEqual(keys("```\nWEB-1"), []);
  const text = "a WEB-1 `WEB-2` b";
  assert.equal(segments(text, ["WEB"]).map((segment) => segment.text).join(""), text);
});

test("the typed text filters after a pause, and at once with Enter or when emptied", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const applied: string[] = [];
  const typed = typedText((text) => applied.push(text));
  typed.write("o");
  context.mock.timers.tick(99);
  typed.write("or");
  context.mock.timers.tick(99);
  assert.deepEqual(applied, []);
  context.mock.timers.tick(1);
  typed.write("ord");
  typed.flush();
  typed.write("orde");
  typed.write("");
  typed.write("x");
  typed.reset();
  context.mock.timers.tick(500);
  assert.deepEqual(applied, ["or", "ord", ""]);
});

test("with a filter, a card goes right below the next card that is shown, not to the end", () => {
  const column = [1, 2, 3, 4].map((number) => line(number, "todo"));
  assert.deepEqual(stepped(column, column.slice(0, 2), 1, "down"), columnTodo(3));
});

test("a prefix with a space or a comma is found, and a link text over its limit isn't a link", () => {
  assert.deepEqual(mentioned(["see MY APP-1 and A,B-2"], ["MY APP", "A,B"]), ["MY APP-1", "A,B-2"]);
  assert.deepEqual([mentioned([`[${"x".repeat(100)} WEB-1](u)`], ["WEB"]), mentioned([`[${"x".repeat(400)} WEB-1](u)`], ["WEB"])], [[], ["WEB-1"]]);
});

test("Enter after the box was cleared doesn't bring the old text back", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const applied: string[] = [];
  const typed = typedText((text) => applied.push(text));
  typed.write("five");
  context.mock.timers.tick(100);
  typed.reset();
  typed.flush();
  typed.write("six");
  typed.reset();
  context.mock.timers.tick(500);
  assert.deepEqual(applied, ["five", ""]);
});
