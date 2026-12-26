import assert from "node:assert/strict";
import test from "node:test";
import { createEnd } from "../web/end.ts";

const areaOf = (scrollTop: number) => {
  const area = { scrollTop, scrollHeight: 1000, clientHeight: 400, clientWidth: 600 };
  return { area, ...createEnd(() => area, (value) => ({ value }), () => () => 0) };
};

test("a list at its end goes to the new end when it is shown again after text arrived", () => {
  const { area, isAtEnd, measure, toEnd, resized } = areaOf(600);
  measure();
  Object.assign(area, { clientHeight: 0, scrollHeight: 0 });
  toEnd();
  measure();
  assert.equal(isAtEnd(), true);
  Object.assign(area, { clientHeight: 400, scrollHeight: 1700, scrollTop: 600 });
  resized();
  assert.equal(area.scrollTop, 1700);
});

test("a list taken to its end by the button stays at the end", () => {
  const { area, isAtEnd, measure, toEnd, hasNewBelow } = areaOf(100);
  measure();
  hasNewBelow.value = true;
  toEnd();
  assert.deepEqual([isAtEnd(), hasNewBelow.value, area.scrollTop], [true, false, 1000]);
});

test("a list taken to its top while it is hidden comes back at the top", () => {
  const { area, measure, toTop, resized } = areaOf(600);
  measure();
  Object.assign(area, { clientHeight: 0, scrollHeight: 0 });
  resized();
  toTop();
  Object.assign(area, { clientHeight: 400, scrollHeight: 1700, scrollTop: 600 });
  resized();
  assert.equal(area.scrollTop, 0);
});

test("a list left above its end stays there after it was hidden, with its notice of new text", () => {
  const { area, isAtEnd, measure, resized, hasNewBelow } = areaOf(100);
  measure();
  hasNewBelow.value = true;
  Object.assign(area, { clientHeight: 0, scrollHeight: 0 });
  measure();
  Object.assign(area, { clientHeight: 400, scrollHeight: 1700 });
  resized();
  assert.deepEqual([isAtEnd(), area.scrollTop, hasNewBelow.value], [false, 100, true]);
});

test("a list within 40 pixels of its end is at the end, and that takes the notice away", () => {
  const { area, isAtEnd, measure, hasNewBelow } = areaOf(560);
  hasNewBelow.value = true;
  measure();
  assert.deepEqual([isAtEnd(), hasNewBelow.value], [false, true]);
  area.scrollTop = 561;
  measure();
  assert.deepEqual([isAtEnd(), hasNewBelow.value], [true, false]);
});

test("a list that left the page comes back where it was read, and not at the top", () => {
  const { area, isAtEnd, measure, resized } = areaOf(100);
  measure();
  Object.assign(area, { clientHeight: 0, scrollTop: 0 });
  resized();
  Object.assign(area, { clientHeight: 400 });
  measure();
  resized();
  assert.deepEqual([isAtEnd(), area.scrollTop], [false, 100]);
  area.scrollTop = 200;
  measure();
  resized();
  assert.equal(area.scrollTop, 200);
});

test("a message that was asked for stays in view when its list comes back to the page", () => {
  for (const before of [600, 300]) {
    const { area, isAtEnd, measure, placed, resized } = areaOf(before);
    measure();
    Object.assign(area, { clientHeight: 0, scrollTop: 0 });
    resized();
    Object.assign(area, { clientHeight: 400, scrollTop: 100 });
    placed();
    measure();
    resized();
    assert.deepEqual([isAtEnd(), area.scrollTop], [false, 100]);
  }
});

test("a message asked for while its list is hidden changes no place", () => {
  const { area, isAtEnd, measure, placed, resized } = areaOf(600);
  measure();
  Object.assign(area, { clientHeight: 0, scrollTop: 0 });
  resized();
  placed();
  Object.assign(area, { clientHeight: 400 });
  resized();
  assert.deepEqual([isAtEnd(), area.scrollTop], [true, 1000]);
});

test("a message asked for while its list is hidden keeps the place above the end", () => {
  const { area, isAtEnd, measure, placed, resized } = areaOf(300);
  measure();
  Object.assign(area, { clientHeight: 0, scrollTop: 0 });
  resized();
  placed();
  Object.assign(area, { clientHeight: 400 });
  resized();
  assert.deepEqual([isAtEnd(), area.scrollTop], [false, 300]);
});

test("who was at the end when the width changed, and then went up, isn't at the end anymore", () => {
  const { area, measure, resized, isAtEnd } = areaOf(600);
  measure();
  Object.assign(area, { clientWidth: 500, scrollHeight: 1200 });
  resized();
  assert.deepEqual([isAtEnd(), area.scrollTop], [true, 1200]);
  area.scrollTop = 300;
  measure();
  assert.equal(isAtEnd(), false);
});

test("a scroll that comes before the notice of another width doesn't change what is held", () => {
  let holds = 0;
  const area = { scrollTop: 300, scrollHeight: 1000, clientHeight: 400, clientWidth: 600 };
  const { measure, resized } = createEnd(() => area, (value) => ({ value }), () => {
    holds += 1;
    return () => 25;
  });
  measure();
  area.clientWidth = 500;
  measure();
  assert.equal(holds, 1);
  resized();
  assert.equal(area.scrollTop, 325);
  measure();
  assert.equal(holds, 1, "the page itself scrolled");
});

test("the end is far only when it is more than one screen away, after a scroll, another size and a way back", () => {
  const { area, isFar, measure, toEnd, toTop, resized } = areaOf(600);
  measure();
  assert.equal(isFar.value, false);
  area.scrollTop = 200;
  measure();
  assert.equal(isFar.value, false, "one screen");
  area.scrollTop = 199;
  measure();
  assert.equal(isFar.value, true);
  area.clientHeight = 500;
  resized();
  assert.equal(isFar.value, false, "a taller window");
  area.clientHeight = 300;
  resized();
  assert.equal(isFar.value, true);
  toEnd();
  assert.equal(isFar.value, false);
  toTop();
  assert.equal(isFar.value, true);
});

test("who is at the end stays there when the scroll is told before a smaller area, and who went up stays up", () => {
  const { area, isAtEnd, measure, toEnd, resized } = areaOf(600);
  toEnd();
  Object.assign(area, { clientHeight: 250, scrollTop: 590 });
  measure();
  assert.deepEqual([isAtEnd(), area.scrollTop], [true, 1000], "the new size may never be told");
  Object.assign(area, { clientHeight: 200, scrollTop: 700 });
  measure();
  assert.equal(isAtEnd(), false);
  resized();
  assert.equal(area.scrollTop, 700);
});

test("who left the end isn't taken back when the area gets smaller, nor who scrolls down in a text that they opened", () => {
  const { area, isAtEnd, measure, toEnd } = areaOf(600);
  toEnd();
  area.scrollTop = 540;
  measure();
  Object.assign(area, { clientHeight: 250, scrollTop: 545 });
  measure();
  assert.deepEqual([isAtEnd(), area.scrollTop], [false, 545]);
  Object.assign(area, { clientHeight: 400 });
  toEnd();
  Object.assign(area, { scrollHeight: 1700, scrollTop: 650 });
  measure();
  assert.deepEqual([isAtEnd(), area.scrollTop], [false, 650]);
});
