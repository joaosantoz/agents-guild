import assert from "node:assert/strict";
import test from "node:test";
import type { HoursStore, PieceOwner } from "../server/core/ports/away.ts";
import { daysOfHours, followHours, saveHoursEvery } from "../server/core/team/hours.ts";

const second = 1000;
const minute = 60 * second;
const day = 24 * 60 * minute;

function world() {
  const clock = { now: 100 * day };
  const start = clock.now;
  const pieces: { owner: PieceOwner; began: number; last: number }[] = [];
  const state = { working: [] as readonly number[], isConnected: true, fails: false };
  const removed: number[] = [];
  const errors: unknown[] = [];
  let writes = 0;
  let timer: { readonly at: number; readonly run: () => void } | null = null;
  const store: HoursStore = {
    save: (extended, begun, now) => {
      if (state.fails) throw new Error("disk full");
      writes += 1;
      extended.forEach((id) => Object.assign(pieces[id] ?? assert.fail(), { last: now }));
      return begun.map((owner) => pieces.push({ owner, began: now, last: now }) - 1);
    },
    removeBefore: (milliseconds) => void removed.push(milliseconds),
  };
  const open = () => followHours({ store, working: () => state.working, isConnected: () => state.isConnected, now: () => clock.now, onError: (error) => void errors.push(error), after: (milliseconds, run) => ((timer = { at: clock.now + milliseconds, run }), () => void (timer = null)) });
  let hours = open();
  hours.start();
  // The timers of the server stop while the computer sleeps.
  const pass = (milliseconds: number) => {
    const end = clock.now + milliseconds;
    for (let next = timer; next && next.at <= end; next = timer) {
      clock.now = next.at;
      next.run();
    }
    clock.now = end;
  };
  const work = (...bots: readonly number[]) => {
    state.working = bots;
    hours.look();
  };
  const crash = (milliseconds: number) => {
    clock.now += milliseconds;
    hours = open();
    hours.start();
  };
  const sleep = (milliseconds: number) => {
    clock.now += milliseconds;
    timer?.run();
  };
  const of = (owner: PieceOwner) => pieces.filter((piece) => piece.owner === owner).map(({ began, last }) => [(began - start) / second, (last - start) / second]);
  return { state, pass, work, crash, sleep, of, removed, errors, writes: () => writes, stop: () => hours.stop(), look: () => hours.look() };
}

test("a turn is a piece from its beginning to its end, and the server has one for all the time", () => {
  const { pass, work, of } = world();
  pass(10 * minute + 5 * second);
  work(1);
  pass(7 * minute);
  work(1, 2);
  pass(20 * second);
  work(2);
  pass(5 * minute);
  assert.deepEqual([of(1), of(2)[0]?.[0]], [[[605, 1045]], 1025]);
  assert.equal(of(null).length, 1);
});

test("while nothing changes it writes once a minute", () => {
  const { pass, work, look, writes } = world();
  work(1);
  const before = writes();
  for (let step = 0; step < 100; step += 1) look();
  assert.equal(writes(), before);
  pass(10 * saveHoursEvery);
  assert.equal(writes(), before + 10);
});

test("a crash loses one minute at most, and the time until the next start isn't known", () => {
  const { pass, work, crash, of } = world();
  work(1);
  pass(10 * minute + 50 * second);
  crash(60 * minute);
  pass(minute);
  assert.deepEqual(of(1), [[0, 600], [4250, 4310]]);
  assert.deepEqual(of(null), [[0, 600], [4250, 4310]]);
});

test("a normal stop saves the last moment", () => {
  const { pass, work, stop, of } = world();
  work(1);
  pass(90 * second);
  stop();
  assert.deepEqual(of(1), [[0, 90]]);
});

test("the sleep of the computer and the time without hc are of nobody", () => {
  const { state, pass, work, sleep, of } = world();
  work(1);
  pass(5 * minute);
  sleep(8 * 60 * minute);
  assert.deepEqual([of(1), of(null)], [[[0, 300], [29_100, 29_100]], [[0, 300], [29_100, 29_100]]]);
  state.isConnected = false;
  pass(3 * minute);
  state.isConnected = true;
  pass(minute);
  assert.deepEqual([of(1).length, of(null).length], [3, 3]);
});

test("less than two minutes without hc are of nobody too", () => {
  const { state, pass, work, look, of } = world();
  work(1);
  pass(5 * minute);
  state.isConnected = false;
  look();
  pass(40 * second);
  state.isConnected = true;
  look();
  pass(2 * minute);
  assert.deepEqual([of(1), of(null)], [[[0, 300], [340, 420]], [[0, 300], [340, 420]]]);
});

test("a clock that goes back begins again, and no piece ends before it began", () => {
  const { pass, work, sleep, of } = world();
  work(1);
  pass(5 * minute);
  sleep(-10 * minute);
  assert.deepEqual([of(1), of(null)], [[[0, 300], [-300, -300]], [[0, 300], [-300, -300]]]);
});

test("a failure of the database reaches only the log, and the next look goes on", () => {
  const { state, pass, work, of, errors } = world();
  state.fails = true;
  work(1);
  assert.equal(errors.length, 1);
  state.fails = false;
  pass(2 * minute);
  assert.equal(of(1).length, 1);
});

test("what is older than 30 days leaves once a day", () => {
  const { pass, removed } = world();
  pass(3 * day + minute);
  assert.deepEqual(removed.map((time) => time / day), [0, 1, 2, 3].map((passed) => 100 + passed - daysOfHours));
});
