import assert from "node:assert/strict";
import test from "node:test";
import { wayTo } from "../web/board/card-way.ts";

const card = (number: number, project = 1) => ({ project, number });

test("each card is added to the way back, in order", () => {
  assert.deepEqual(wayTo([], card(1), card(2)), [card(1)]);
  assert.deepEqual(wayTo([card(1)], card(2), card(3)), [card(1), card(2)]);
});

test("a card that is already in the way takes it back to there, and the present one changes nothing", () => {
  assert.deepEqual(wayTo([card(1), card(2)], card(3), card(1)), []);
  assert.deepEqual(wayTo([card(1), card(2)], card(3), card(2)), [card(1)]);
  assert.deepEqual(wayTo([card(1)], card(2), card(2)), [card(1)]);
});

test("the same number in another project is another card", () => {
  assert.deepEqual(wayTo([card(1)], card(2), card(1, 2)), [card(1), card(2)]);
});
