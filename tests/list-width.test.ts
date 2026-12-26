import assert from "node:assert/strict";
import test from "node:test";
import { draggedTo, keyedTo, longestIn, saveWidth, sizeText, storedWidth } from "../web/list/width.ts";
import { memory } from "./memory-storage.ts";

const open = (width: number) => ({ isSmall: false, width });
const small = (width: number) => ({ isSmall: true, width });

test("a saved width that is wrong counts as the usual one", () => {
  const storage = memory();
  assert.equal(storedWidth(storage), 300);
  saveWidth(256, storage);
  assert.equal(storedWidth(storage), 256);
  for (const wrong of ["", "wide", "-300", "219", "401", "1e2", "250.5", "NaN"]) assert.equal(storedWidth({ getItem: () => wrong }), 300, wrong);
});

test("the middle keeps 400 pixels beside the list and what is open at the right", () => {
  assert.deepEqual([longestIn(1440, null), longestIn(761, null), longestIn(1041, "profile"), longestIn(1101, "terminal"), longestIn(1150, "file")], [400, 361, 341, 301, 350]);
  assert.equal(longestIn(420, null), 300);
});

test("the edge follows the hand, waits at the smallest width and changes to only the pictures without blinking", () => {
  assert.deepEqual([300.4, 900, 219, 138].map((wanted) => draggedTo(wanted, open(300), 360)), [open(300), open(360), open(220), open(220)]);
  assert.deepEqual(draggedTo(137, open(220), 400), small(220));
  assert.deepEqual([139, 150].map((wanted) => draggedTo(wanted, small(220), 400)), [small(220), small(220)]);
  assert.deepEqual(draggedTo(151, small(220), 400), open(220));
});

test("the keys change the width, and only the pictures come after the smallest one", () => {
  assert.deepEqual([keyedTo("ArrowRight", false, open(300), 400), keyedTo("ArrowRight", true, open(380), 400), keyedTo("ArrowLeft", true, open(300), 400), keyedTo("ArrowLeft", false, open(225), 400)], [open(310), open(400), open(260), open(220)]);
  assert.deepEqual([keyedTo("ArrowLeft", false, open(220), 400), keyedTo("ArrowRight", true, small(300), 400), keyedTo("ArrowLeft", false, small(300), 400)], [small(220), open(220), small(300)]);
  assert.deepEqual([keyedTo("Home", false, open(300), 400), keyedTo("End", false, small(300), 360), keyedTo("a", false, open(300), 400)], [small(300), open(360), null]);
});

test("the edge says its width in words", () => {
  assert.deepEqual([sizeText(open(300)), sizeText(small(300))], ["300 pixels", "Only the pictures"]);
});
