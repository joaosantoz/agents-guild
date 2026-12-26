import assert from "node:assert/strict";
import test from "node:test";
import { createLinks } from "../server/core/terminals/links.ts";

const address = { machine: "vm", terminal: "t1" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function link() {
  const clock = { time: 100_000 };
  const timers: (() => void)[] = [];
  const asked: ((isAnswered: boolean) => void)[] = [];
  const typed: string[] = [];
  const links = createLinks({
    terminals: { answers: () => new Promise((resolve) => void asked.push(resolve)) },
    now: () => clock.time,
    after: (_milliseconds, run) => {
      timers.push(run);
      return () => void timers.splice(timers.indexOf(run), 1);
    },
    onError: (error) => void typed.push(`error ${error instanceof Error ? error.message : String(error)}`),
  });
  const type = (key: string, machine: string | null = "vm") => links.type({ ...address, machine }, () => void typed.push(key), () => void typed.push(`lost ${key}`));
  const answer = async (isAnswered = true) => {
    asked.at(-1)?.(isAnswered);
    await settle();
  };
  const later = (milliseconds: number) => {
    clock.time += milliseconds;
    timers.shift()?.();
  };
  return { links, clock, timers, asked, typed, type, answer, later };
}

test("the first key after a pause waits for an answer, and the next ones keep their order behind it", async () => {
  const { type, typed, asked, answer } = link();
  type("a");
  type("b");
  assert.deepEqual([typed, asked.length], [[], 1]);
  await answer();
  type("c");
  assert.deepEqual([typed, asked.length], [["a", "b", "c"], 1]);
});

test("without an answer, or with one that comes after 2 s, none of the waiting keys is typed", async () => {
  const { type, typed, clock, answer } = link();
  type("a");
  type("b");
  await answer(false);
  type("c");
  clock.time += 1500;
  type("d");
  clock.time += 501;
  await answer();
  assert.deepEqual(typed, ["lost a", "lost b", "lost c", "lost d"]);
});

test("a waiting key whose send fails is lost with the ones after it, and the error has an owner", async () => {
  const { links, typed, type, answer } = link();
  type("a");
  links.type(address, () => { throw new Error("no write"); }, () => void typed.push("lost b"));
  type("c");
  await answer();
  assert.deepEqual(typed, ["a", "error no write", "lost b", "lost c"]);
});

test("a key is typed at once only if the last answer was asked less than 2 s ago", async () => {
  const { type, typed, clock, answer } = link();
  type("a");
  await answer();
  clock.time += 1999;
  type("b");
  clock.time += 1;
  type("c");
  assert.deepEqual(typed, ["a", "b"]);
});

test("a key typed when the last answer is more than 1 s old goes at once and asks again", async () => {
  const { type, typed, asked, clock, answer } = link();
  type("a");
  await answer();
  clock.time += 999;
  type("b");
  assert.equal(asked.length, 1);
  clock.time += 1;
  type("c");
  assert.deepEqual([asked.length, typed], [2, ["a", "b", "c"]]);
  await answer();
  clock.time += 1999;
  type("d");
  assert.deepEqual(typed, ["a", "b", "c", "d"]);
});

test("the workspace is asked each second only while someone types, for 10 s", async () => {
  const { type, asked, timers, answer, later, links } = link();
  assert.equal(timers.length, 0);
  type("a");
  await answer();
  for (let second = 1; second <= 9; second += 1) {
    later(1000);
    await answer();
  }
  assert.equal(asked.length, 10);
  later(1000);
  assert.deepEqual([asked.length, timers.length], [10, 0]);
  type("b");
  links.stop();
  assert.equal(timers.length, 0);
});

test("a terminal of this computer is never asked about", () => {
  const { type, typed, asked, timers } = link();
  type("a", null);
  assert.deepEqual([typed, asked.length, timers.length], [["a"], 0, 0]);
});

test("a message asks the workspace once, and one of this computer doesn't", async () => {
  const { links, asked, answer } = link();
  assert.equal(await links.answers({ ...address, machine: null }), true);
  const first = links.answers(address);
  await answer(false);
  assert.deepEqual([await first, asked.length], [false, 1]);
});
