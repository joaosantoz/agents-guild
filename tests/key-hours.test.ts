import assert from "node:assert/strict";
import test from "node:test";
import { createKeyHours } from "../server/core/team/key-hours.ts";

const sessionOf = (terminal: string) => ({ address: { machine: null, terminal }, createdAtMilliseconds: 10 });
const [one, other] = [sessionOf("t1"), sessionOf("t2")];

function world() {
  const saved: [string, number][] = [];
  const errors: string[] = [];
  const state = { fails: false, tries: 0 };
  const hours = createKeyHours({
    save: ({ address }, atMilliseconds) => {
      state.tries += 1;
      if (state.fails) throw new Error("the disk is full");
      saved.push([address.terminal, atMilliseconds]);
    },
    onError: (error) => void errors.push(String(error)),
  });
  return { hours, saved, errors, state };
}

test("a key changes only the memory, and many keys make one write for each terminal", () => {
  const { hours, saved, state } = world();
  hours.typed(one, 1, 100);
  hours.typed(one, 2, 200);
  hours.typed(other, 1, 150);
  assert.deepEqual([state.tries, hours.lastOf(one), hours.lastOf(other), hours.lastOf(sessionOf("t3"))], [0, 200, 150, null]);
  hours.save();
  hours.save();
  assert.deepEqual(saved, [["t1", 200], ["t2", 150]]);
});

test("what the terminal answers by itself is no key", () => {
  const { hours, saved } = world();
  hours.typed(one, 0, 100);
  assert.equal(hours.lastOf(one), null);
  hours.typed(one, 1, 200);
  hours.typed(one, 1, 300);
  hours.save();
  assert.deepEqual([hours.lastOf(one), saved], [200, [["t1", 200]]]);
});

test("a write that fails is told once for each run of failures, and the hour goes with the next keys", () => {
  const { hours, saved, errors, state } = world();
  state.fails = true;
  hours.typed(one, 1, 100);
  hours.save();
  hours.typed(one, 2, 200);
  hours.save();
  assert.deepEqual([errors, hours.lastOf(one)], [["Error: the disk is full"], 200]);
  state.fails = false;
  hours.typed(other, 1, 300);
  hours.save();
  assert.deepEqual(saved, [["t1", 200], ["t2", 300]]);
  state.fails = true;
  hours.typed(one, 3, 400);
  hours.save();
  assert.equal(errors.length, 2);
});
