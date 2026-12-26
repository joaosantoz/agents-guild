import assert from "node:assert/strict";
import { test } from "node:test";
import { createSamePlace } from "../web/inbox/same-place.ts";

function start() {
  const clock = { now: 1000 };
  const place = createSamePlace(() => clock.now);
  const click = (button: string, x = 100, isPointer = true) => place.isStray({ x, y: 50, button, isPointer });
  assert.equal(click("first"), false);
  clock.now += 5000;
  place.moved();
  return { clock, click };
}

test("a click in the same place, on a button that just came there, is not for it, however late the line left", () => {
  const { clock, click } = start();
  assert.deepEqual([click("second"), click("second", 110)], [true, true]);
  clock.now += 600;
  assert.equal(click("second"), false);
});

test("the same button, another place and the keyboard always work", () => {
  assert.equal(start().click("first"), false);
  assert.equal(start().click("second", 130), false);
  assert.equal(start().click("second", 100, false), false);
});
