import assert from "node:assert/strict";
import test from "node:test";
import { fullText, notPinnedOf, pinnedOf, pinOf, pinState, shapeOf } from "../web/list/pins.ts";

const bot = (id: number, pinnedAtMilliseconds?: number, project = 1) => ({ id, project, ...(pinnedAtMilliseconds !== undefined && { pinnedAtMilliseconds }) });
const ids = (bots: readonly { readonly id: number }[]) => bots.map(({ id }) => id);

test("the pinned bots leave the list and stand in the order in which they were pinned", () => {
  const bots = [bot(1, 30), bot(2), bot(3, 10), bot(4)];
  assert.deepEqual([ids(pinnedOf(bots)), ids(notPinnedOf(bots)), ids(bots)], [[3, 1], [2, 4], [1, 2, 3, 4]]);
});

test("a fourth bot can't be pinned in a project, and a pinned one can always leave", () => {
  const three = [bot(1, 1), bot(2, 2), bot(3, 3)];
  assert.deepEqual(pinOf(bot(4), three), { action: "pin", text: "Pin to the top", isFull: true });
  assert.deepEqual(pinOf(bot(4), three.slice(1)), { action: "pin", text: "Pin to the top", isFull: false });
  assert.equal(pinOf(bot(5, undefined, 2), three).isFull, false);
  assert.deepEqual(pinOf(bot(1, 1), three), { action: "unpin", text: "Unpin", isFull: false });
});

test("one or two bots are larger than three, and more go in rows of three", () => {
  assert.deepEqual([1, 2, 3, 5].map((count) => shapeOf(count)).map(({ columns, figure }) => [columns, figure]), [[1, 88], [2, 88], [3, 64], [3, 64]]);
});

test("a pinned bot says that it works, and not each step", () => {
  assert.deepEqual([pinState({ isStep: true, state: "Reading" }), pinState({ isStep: false, state: "Needs you" })], ["Working", "Needs you"]);
});

test("the sentence of the limit names the project only when there is another one", () => {
  assert.deepEqual([fullText(null), fullText("Orchard")], ["3 bots are pinned. Unpin one first.", "3 bots of Orchard are pinned. Unpin one first."]);
});
