import assert from "node:assert/strict";
import { test } from "node:test";
import { boxPlace, createShownKey } from "../web/board/card-box.ts";

const page = { width: 1000, height: 800 };
const box = { width: 200, height: 60 };

test("the box is above the key, with its text at the beginning of the key", () => {
  assert.deepEqual(boxPlace({ left: 300, top: 400, bottom: 420 }, box, page), { left: 286, top: 332 });
});

test("the box is below the key when there is no room above it", () => {
  assert.equal(boxPlace({ left: 300, top: 80, bottom: 100 }, box, page).top, 12);
  assert.equal(boxPlace({ left: 300, top: 79, bottom: 99 }, box, page).top, 107);
});

test("the box stays 12 px inside the window", () => {
  assert.equal(boxPlace({ left: 5, top: 400, bottom: 420 }, box, page).left, 12);
  assert.equal(boxPlace({ left: 950, top: 400, bottom: 420 }, box, page).left, 788);
});

test("the box opens after 300 ms with the pointer, and changes to another key at once", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: { value: string | null } = { value: null };
  const keys = createShownKey(shown);
  keys.point("WEB-1");
  context.mock.timers.tick(299);
  assert.equal(shown.value, null);
  context.mock.timers.tick(1);
  assert.equal(shown.value, "WEB-1");
  keys.leave();
  keys.point("WEB-2");
  assert.equal(shown.value, "WEB-2");
  context.mock.timers.tick(1000);
  assert.equal(shown.value, "WEB-2");
});

test("a pointer that only passes opens nothing", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: { value: string | null } = { value: null };
  const keys = createShownKey(shown);
  keys.point("WEB-1");
  context.mock.timers.tick(200);
  keys.leave();
  context.mock.timers.tick(1000);
  assert.equal(shown.value, null);
});

test("the box leaves 150 ms after the pointer, and stays while the pointer is on it", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: { value: string | null } = { value: null };
  const keys = createShownKey(shown);
  keys.show("WEB-1");
  keys.leave();
  context.mock.timers.tick(149);
  keys.stay();
  context.mock.timers.tick(1000);
  assert.equal(shown.value, "WEB-1");
  keys.leave();
  context.mock.timers.tick(150);
  assert.equal(shown.value, null);
});

test("a key that leaves the page takes only its own box, also one that didn't open yet", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: { value: string | null } = { value: null };
  const keys = createShownKey(shown);
  keys.show("WEB-1");
  keys.drop("WEB-2");
  assert.equal(shown.value, "WEB-1");
  keys.drop("WEB-1");
  assert.equal(shown.value, null);
  keys.point("WEB-3");
  keys.drop("WEB-3");
  context.mock.timers.tick(1000);
  assert.equal(shown.value, null);
});
