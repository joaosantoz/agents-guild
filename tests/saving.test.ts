import assert from "node:assert/strict";
import { test } from "node:test";
import { createSaving, type SavingStep } from "../web/saving.ts";

function world() {
  const steps: SavingStep[] = [];
  const timers = new Map<() => void, number>();
  const saving = createSaving((step) => steps.push(step), (milliseconds, work) => {
    timers.set(work, milliseconds);
    return () => void timers.delete(work);
  });
  const pass = (milliseconds: number) => {
    for (const [work, wait] of timers) if (wait === milliseconds) work();
  };
  return { saving, steps, timers, pass };
}

test("a save says nothing for 1 s, and that it has no answer after 10 s", () => {
  const { saving, steps, pass } = world();
  saving.begin();
  pass(1000);
  pass(10_000);
  assert.deepEqual(steps, ["none", "asked", "saving", "lost"]);
});

test("another try says at once that it is being saved, for 10 s more", () => {
  const { saving, steps, pass } = world();
  const first = saving.begin();
  pass(10_000);
  const second = saving.begin();
  assert.deepEqual([steps.at(-1), saving.isNewest(first), saving.isNewest(second)], ["saving", false, true]);
  pass(10_000);
  assert.equal(steps.at(-1), "lost");
});

test("a save that ended has no notice later", () => {
  const { saving, steps, timers } = world();
  saving.begin();
  saving.end();
  assert.deepEqual([steps.at(-1), timers.size], ["none", 0]);
});
