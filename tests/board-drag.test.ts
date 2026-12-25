import assert from "node:assert/strict";
import test from "node:test";
import type { BoardListAnswer, CardLineView, CardPlace } from "../contract/board.ts";
import { type ColumnBox, edgeOf, hasBegun, type Held, leanOf, roomFor, speedOf, spotOf, topOf } from "../web/board/drag.ts";
import { dropped, movedIn } from "../web/board/moves.ts";
import { createMover, inPlace } from "../web/motion/mover.ts";
import { stepOf } from "../web/motion/spring.ts";

const column = (place: CardPlace, left: number, numbers: readonly number[]): ColumnBox => ({ place, left, right: left + 200, top: 100, cards: numbers.map((number, index) => ({ number, top: 100 + index * 108, height: 100 })) });
const columns = [column("backlog", 0, [1, 2, 3]), column("todo", 210, [4, 5]), column("doing", 420, []), column("done", 630, [6, 7])];
const area = { left: 0, top: 50, right: 840, bottom: 600 };
const held = (number: number, from: CardPlace): Held => ({ number, from, height: 100 });
const at = (x: number, y: number, card = held(1, "backlog")) => spotOf(columns, area, card, { x, y });

const roomOf = (card: Held, x: number, y: number) => [...roomFor(columns, card, spotOf(columns, area, card, { x, y }))];
const outlineOf = (card: Held, x: number, y: number) => topOf(columns, card, spotOf(columns, area, card, { x, y }) ?? assert.fail("no place"));

test("a drag begins after 4 pixels, so a click stays a click", () => {
  assert.deepEqual([hasBegun({ x: 5, y: 5 }, { x: 8, y: 6 }), hasBegun({ x: 5, y: 5 }, { x: 5, y: 9 })], [false, true]);
});

test("the middle of the card says where it goes, between the cards of the nearest column", () => {
  assert.deepEqual(at(300, 149), { place: "todo", index: 0, before: 4 });
  assert.deepEqual(at(300, 151), { place: "todo", index: 1, before: 5 });
  assert.deepEqual(at(300, 590), { place: "todo", index: 2, before: null });
  assert.deepEqual(at(500, 300), { place: "doing", index: 0, before: null });
  assert.deepEqual([at(203, 149)?.place, at(208, 149)?.place], ["backlog", "todo"]);
  assert.deepEqual(at(100, 300), { place: "backlog", index: 1, before: 3 });
});

test("outside of the columns the card goes nowhere", () => {
  assert.deepEqual([at(300, 49), at(300, 601), at(-1, 200), at(841, 200)], [null, null, null, null]);
});

test("in Done the card goes to the place that the app gives, and one that is already there has none", () => {
  assert.deepEqual(at(700, 500), { place: "done", index: 0, before: null });
  assert.equal(at(700, 500, held(6, "done")), null);
  assert.deepEqual(at(300, 149, held(6, "done")), { place: "todo", index: 0, before: 4 });
});

test("the others make room, and close the space that the card left", () => {
  assert.deepEqual(roomOf(held(1, "backlog"), 300, 151), [[2, -108], [3, -108], [5, 108]]);
  assert.deepEqual(roomOf(held(1, "backlog"), 100, 149), []);
  assert.deepEqual(roomOf(held(1, "backlog"), 100, 300), [[2, -108]]);
  assert.deepEqual(roomOf(held(3, "backlog"), 100, 110), [[1, 108], [2, 108]]);
  assert.deepEqual(roomOf(held(1, "backlog"), 300, 20), [[2, -108], [3, -108]]);
});

test("the outline is where the card will be, also in an empty column", () => {
  assert.deepEqual([outlineOf(held(1, "backlog"), 300, 151), outlineOf(held(1, "backlog"), 500, 300), outlineOf(held(1, "backlog"), 100, 149), outlineOf(held(1, "backlog"), 100, 300)], [208, 100, 100, 208]);
});

test("an edge is near at less than 40 pixels, on both sides of it", () => {
  assert.deepEqual([edgeOf(139, 100, 900), edgeOf(140, 100, 900), edgeOf(61, 100, 900), edgeOf(60, 100, 900), edgeOf(861, 100, 900), edgeOf(860, 100, 900)], [-1, 0, -1, 0, 1, 0]);
});

test("the speed is the one of the last moments, and a hand that stopped has none", () => {
  const samples = [{ x: 0, y: 0, at: 0 }, { x: 500, y: 0, at: 450 }, { x: 540, y: 20, at: 490 }];
  assert.deepEqual(speedOf(samples, 500), { right: 1000, down: 500 });
  assert.deepEqual([speedOf(samples, 700), speedOf([], 0)], [{ right: 0, down: 0 }, { right: 0, down: 0 }]);
  assert.deepEqual([leanOf(400), leanOf(4000), leanOf(-4000)], [1, 2, -2]);
});

test("a spring with less damping passes its place a little, keeps the speed that it had, and stops", () => {
  const places: number[] = [];
  let spring = { at: 100, speed: 0 };
  while ((spring.at !== 0 || spring.speed !== 0) && places.length < 300) {
    spring = stepOf(spring, 0, { seconds: 0.38, passed: 0.01, fine: 0.1, damping: 0.8 });
    places.push(spring.at);
  }
  assert.ok(places.length < 100, `${places.length} steps`);
  assert.ok(Math.min(...places) < -0.5 && Math.min(...places) > -5, String(Math.min(...places)));
  const thrown = stepOf({ at: 0, speed: 1000 }, 0, { seconds: 0.38, passed: 0.001, fine: 0.001, damping: 0.8 });
  assert.ok(thrown.at > 0.9 && thrown.at < 1);
  const once = stepOf({ at: 100, speed: 50 }, 0, { seconds: 0.38, passed: 0.1, fine: 0.001, damping: 0.8 });
  const twice = [1, 2].reduce((from) => stepOf(from, 0, { seconds: 0.38, passed: 0.05, fine: 0.001, damping: 0.8 }), { at: 100, speed: 50 });
  assert.ok(Math.abs(once.at - twice.at) < 1e-6 && Math.abs(once.speed - twice.speed) < 1e-6);
});

test("a held card is exactly in the hand while it lifts, and goes on from there with the speed of the hand", () => {
  const asked: ((now: number) => void)[] = [];
  const piece = createMover((work) => void asked.push(work)).piece();
  const element = { style: { transform: "", opacity: "" } };
  let now = 1000;
  const run = () => asked.shift()?.((now += 10));
  piece.showIn(element);
  piece.move({ to: { ...inPlace, size: 1.025 }, seconds: 0.22, ended: () => {} });
  piece.hold({ right: 50, down: 30 });
  run();
  run();
  assert.match(element.style.transform, /^translateX\(50\.00px\) translateY\(30\.00px\) scale\(1\.0/);
  piece.throwFrom(50, 30, { right: 1000, down: 0 });
  piece.move({ to: inPlace, seconds: 0.38, damping: 0.8, ended: () => {} });
  run();
  assert.ok(piece.right() > 50 && piece.down() < 30);
  for (let frame = 0; frame < 200 && asked.length; frame += 1) run();
  assert.deepEqual([element.style.transform, asked.length], ["", 0]);
});

const line = (number: number, place: CardPlace) => ({ number, place }) as CardLineView;
const list = { lines: [line(1, "todo"), line(2, "todo"), line(3, "doing"), line(4, "done")], doneCount: 30 } as unknown as BoardListAnswer;
const orderOf = ({ lines }: BoardListAnswer, place: CardPlace) => lines.filter((one) => one.place === place).map(({ number }) => number);

test("the board shows a card in its new place before the server answers", () => {
  assert.deepEqual(orderOf(movedIn(list, 3, { place: "todo", before: 2 }), "todo"), [1, 3, 2]);
  assert.deepEqual(orderOf(movedIn(list, 1, { place: "todo", before: null }), "todo"), [2, 1]);
  assert.deepEqual(orderOf(movedIn(list, 1, { place: "doing", before: null }), "doing"), [3, 1]);
  const done = movedIn(list, 1, { place: "done", before: null });
  assert.deepEqual([orderOf(done, "done"), done.doneCount, movedIn(list, 4, { place: "todo", before: null }).doneCount], [[1, 4], 31, 29]);
  assert.equal(movedIn(list, 9, { place: "todo", before: null }), list);
});

test("with a filter, a card let go between the same visible cards doesn't move, and the last one doesn't go to the end", () => {
  const shown = [line(1, "backlog"), line(4, "backlog")];
  assert.deepEqual([dropped(shown, 1, "backlog", 4), dropped(shown, 4, "backlog", null)], [null, null]);
  assert.deepEqual([dropped(shown, 4, "backlog", 1), dropped(shown, 1, "backlog", null), dropped(shown, 1, "todo", null)], [{ place: "backlog", before: 1 }, { place: "backlog", before: null }, { place: "todo", before: null }]);
});

test("with hidden cards before, between and after, a card moves only when its visible neighbours change, and the hidden ones keep their order", () => {
  const all = [11, 1, 12, 2, 13, 3, 14].map((number) => line(number, "backlog"));
  const board = { lines: [...all, line(21, "todo"), line(4, "todo"), line(22, "todo")], doneCount: 0 } as unknown as BoardListAnswer;
  const shown = board.lines.filter(({ number }) => number < 10);
  const seen = [column("backlog", 0, [1, 2, 3]), column("todo", 210, [4])];
  const letGo = (number: number, from: CardPlace, x: number, y: number) => {
    const spot = spotOf(seen, area, held(number, from), { x, y }) ?? assert.fail("no place");
    const target = dropped(shown, number, spot.place, spot.before);
    return target && [orderOf(movedIn(board, number, target), "backlog"), orderOf(movedIn(board, number, target), "todo")];
  };
  // A shake of 6 pixels, and the card that is alone in its column.
  assert.deepEqual([letGo(1, "backlog", 106, 150), letGo(2, "backlog", 100, 264), letGo(3, "backlog", 94, 366), letGo(4, "todo", 316, 150), letGo(4, "todo", 310, 590)], [null, null, null, null, null]);
  const todo = [21, 4, 22];
  assert.deepEqual(letGo(3, "backlog", 100, 220), [[11, 1, 12, 3, 2, 13, 14], todo]);
  assert.deepEqual(letGo(1, "backlog", 100, 300), [[11, 12, 2, 13, 1, 3, 14], todo]);
  assert.deepEqual(letGo(1, "backlog", 100, 590), [[11, 12, 2, 13, 3, 14, 1], todo]);
  assert.deepEqual(letGo(2, "backlog", 310, 110), [[11, 1, 12, 13, 3, 14], [21, 2, 4, 22]]);
});
