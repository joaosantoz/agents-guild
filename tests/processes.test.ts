import assert from "node:assert/strict";
import test from "node:test";
import { endAll, endProcess, isAlive, processIn } from "./processes.ts";

const wrong = [0, -1, -process.pid, 1.5, NaN, null, undefined, "7"];

test("a file has the number of a process only as a whole number above 0", () => {
  assert.deepEqual(["", "\n", "text", "0", "00", "-7", "1.5", "7 8", "7e3", "0x7", "99999999999999999999"].map(processIn), Array.from({ length: 11 }, () => null));
  assert.deepEqual(["7", " 4321\n"].map(processIn), [7, 4321]);
});

test("what isn't the number of a process ends nobody, and the error says why", () => {
  const ended: unknown[] = [];
  const kill = (id: number, signal: string) => ended.push([id, signal]);
  wrong.forEach((id) => assert.throws(() => endProcess(id, "SIGKILL", kill), { message: `${String(id)} isn't the number of a process, so nothing was ended` }));
  assert.deepEqual(ended, []);
  endProcess(7, "SIGKILL", kill);
  assert.deepEqual(ended, [[7, "SIGKILL"]]);
});

test("the programs of a list still end when one of the numbers is wrong, and the error says which one", () => {
  const ended: number[] = [];
  const end = (ids: readonly unknown[]) => endAll(ids, (id) => ended.push(id), (id) => id !== 8);
  assert.throws(() => end([7, 0, 8, -9, 10]), /these aren't numbers of a process, so nothing was ended for them/);
  assert.deepEqual(ended, [7, 10]);
  end([11]);
  assert.deepEqual(ended, [7, 10, 11]);
});

test("a wrong number isn't alive", () => {
  assert.deepEqual([0, -1, NaN, process.pid].map(isAlive), [false, false, false, true]);
});
