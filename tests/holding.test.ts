import assert from "node:assert/strict";
import test from "node:test";
import { holdPlace, type Scrolled } from "../web/holding.ts";

// Entries one below the other in an area that starts at 100 px of the screen.
function screen(scrollTop: number, heights: number[]) {
  const area: Scrolled = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: () => entries,
  };
  const entries = heights.map((_, index) => ({ getBoundingClientRect: () => ({ top: 100 - area.scrollTop + heights.slice(0, index).reduce((sum, height) => sum + height, 0) }) }));
  const grow = async () => void (heights[0] = (heights[0] ?? 0) + 30);
  return { area, entries, grow };
}

test("who reads in the middle keeps the same line when an entry above grows", async () => {
  const { area, entries, grow } = screen(90, [100, 100, 100]);
  const before = entries[1]?.getBoundingClientRect().top;
  await holdPlace(area, false, () => assert.fail("moved to the end"), grow);
  assert.deepEqual([entries[1]?.getBoundingClientRect().top, area.scrollTop], [before, 120]);
});

test("who is at the end stays at the end", async () => {
  const { area, grow } = screen(90, [100, 100]);
  let isAtEnd = false;
  await holdPlace(area, true, () => void (isAtEnd = true), grow);
  assert.deepEqual([isAtEnd, area.scrollTop], [true, 90]);
});
