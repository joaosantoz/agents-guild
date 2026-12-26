import assert from "node:assert/strict";
import test from "node:test";
import { createEnd } from "../web/end.ts";
import { hold, holdLine, holdPlace, type Lined, type Scrolled } from "../web/holding.ts";

// Entries one below the other in an area that starts at 100 px of the screen.
function screen(scrollTop: number, heights: number[]) {
  const area: Scrolled = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: () => entries,
  };
  const entries = heights.map((_, index) => ({ isConnected: true, getBoundingClientRect: () => ({ top: 100 - area.scrollTop + heights.slice(0, index).reduce((sum, height) => sum + height, 0) }) }));
  const grow = async () => void (heights[0] = (heights[0] ?? 0) + 30);
  return { area, entries, grow };
}

test("who reads in the middle keeps the same line when an entry above grows", async () => {
  const { area, entries, grow } = screen(90, [100, 100, 100]);
  const before = entries[1]?.getBoundingClientRect().top;
  await holdPlace(area, false, () => assert.fail("moved to the end"), grow);
  assert.deepEqual([entries[1]?.getBoundingClientRect().top, area.scrollTop], [before, 120]);
});

test("a long list measures only a few entries", () => {
  const { area, entries } = screen(25_050, Array.from({ length: 500 }, () => 100));
  const measured = new Set<number>();
  const counted = entries.map(({ getBoundingClientRect }, index) => ({ isConnected: true, getBoundingClientRect: () => (measured.add(index), getBoundingClientRect()) }));
  hold({ ...area, querySelectorAll: () => counted });
  assert.ok(measured.has(251) && measured.size <= 10, `${measured.size} entries`);
});

test("who is at the end stays at the end", async () => {
  const { area, grow } = screen(90, [100, 100]);
  let isAtEnd = false;
  await holdPlace(area, true, () => void (isAtEnd = true), grow);
  assert.deepEqual([isAtEnd, area.scrollTop], [true, 90]);
});

function hidden(scrollTop: number) {
  const { area, entries, grow } = screen(scrollTop, [100, 100, 100, 1000]);
  const shown = Object.assign(area, { clientHeight: 400, clientWidth: 600, scrollHeight: 1300 });
  const end = createEnd(() => shown, (value) => ({ value }), hold);
  end.measure();
  const leave = () => {
    Object.assign(shown, { clientHeight: 0, scrollTop: 0 });
    end.resized();
  };
  const comeBack = () => {
    Object.assign(shown, { clientHeight: 400 });
    end.resized();
  };
  return { area: shown, entries, grow, leave, comeBack };
}

test("who reads in the middle finds the same line when an entry above grew while the list was hidden", async () => {
  const { area, entries, grow, leave, comeBack } = hidden(90);
  const before = entries[1]?.getBoundingClientRect().top;
  for (const scrollTop of [120, 150]) {
    leave();
    await grow();
    comeBack();
    assert.deepEqual([entries[1]?.getBoundingClientRect().top, area.scrollTop], [before, scrollTop]);
  }
});

test("a list that changed its width in view keeps the same line, and comes back to it", async () => {
  const { area, entries, grow, leave, comeBack: resize } = hidden(90);
  const before = entries[1]?.getBoundingClientRect().top;
  await grow();
  area.clientWidth = 500;
  resize();
  assert.deepEqual([entries[1]?.getBoundingClientRect().top, area.scrollTop], [before, 120]);
  leave();
  resize();
  assert.equal(area.scrollTop, 120);
});

test("a list whose text was opened in view stays where it is, and comes back there", async () => {
  const { area, grow, leave, comeBack: resize } = hidden(90);
  await grow();
  resize();
  assert.equal(area.scrollTop, 90);
  leave();
  resize();
  assert.equal(area.scrollTop, 90);
});

test("a list whose entry in view was taken away while it was hidden comes back where it was", async () => {
  const { area, entries, grow, leave, comeBack } = hidden(90);
  leave();
  await grow();
  Object.assign(entries[1] ?? assert.fail(), { isConnected: false });
  comeBack();
  assert.equal(area.scrollTop, 90);
});

// One long answer with paragraphs of `heights`, and a short message below it.
function longAnswer(scrollTop: number, heights: number[]) {
  const sum = (count: number) => heights.slice(0, count).reduce((total, height) => total + height, 0);
  const at = (top: () => number, height: () => number) => ({ isConnected: true, getBoundingClientRect: () => ({ top: 100 - area.scrollTop + top(), height: height() }) });
  const paragraphs = heights.map((_, index) => at(() => sum(index), () => heights[index] ?? 0));
  const entries = [
    { ...at(() => 0, () => sum(heights.length)), querySelectorAll: () => paragraphs },
    { ...at(() => sum(heights.length), () => 40), querySelectorAll: () => [] },
  ];
  const area: Lined = { scrollTop, clientHeight: 400, getBoundingClientRect: () => ({ top: 100 }), querySelectorAll: () => entries };
  const widen = (factor: number) => heights.forEach((height, index) => (heights[index] = height * factor));
  return { area, paragraphs, widen };
}

test("inside an answer larger than the view, the paragraph that begins in view stays, at its start and at its end", () => {
  for (const index of [1, 10, 18]) {
    const { area, paragraphs, widen } = longAnswer(index * 100 - 50, Array.from({ length: 20 }, () => 100));
    const top = () => paragraphs[index]?.getBoundingClientRect().top;
    const before = top();
    const moved = holdLine(area);
    for (const factor of [1.3, 0.5, 1 / 0.65]) {
      widen(factor);
      area.scrollTop += moved();
      assert.ok(Math.abs((top() ?? 0) - (before ?? 0)) < 0.01, `paragraph ${index}: ${top()}`);
    }
  }
});

test("a paragraph larger than the view keeps the same part of it, and one that was drawn again leaves its entry held", () => {
  const { area, paragraphs, widen } = longAnswer(1000, [2000]);
  const moved = holdLine(area);
  widen(1.5);
  area.scrollTop += moved();
  assert.equal(area.scrollTop, 1500);
  Object.assign(paragraphs[0] ?? assert.fail(), { isConnected: false });
  widen(2);
  assert.equal(typeof moved(), "number");
});
