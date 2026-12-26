import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { batteryIn, createMacAwake } from "../server/adapters/macos/awake.ts";
import type { Battery } from "../server/core/ports/awake.ts";
import { longestBackground, longestLimit, longestOverdue, needsAwake, type TeamWork } from "../server/core/team/awake-reason.ts";
import { createKeepAwake, lingerMilliseconds, lookInterval } from "../server/core/team/keep-awake.ts";
import { keepAwakeOf } from "../server/main.ts";

const now = 1_000_000_000;
const hour = 60 * 60_000;
type Bot = TeamWork["bots"][number];
type Queue = TeamWork["queues"][number];
type Delivery = Queue["deliveries"][number];

const quietBot: Bot = { id: 1, agent: "claude", state: { kind: "ready" }, turn: { kind: "none" }, background: { kind: "notKnown" } };
const background = (startedAtMilliseconds: number): Bot["background"] => ({ kind: "known", total: 1, works: [{ kind: "command", name: null, startedAtMilliseconds }], keys: ["one"] });
const waiting = (waitsBecause: Delivery["waitsBecause"], more: Partial<Delivery> = {}): Delivery => ({ state: "waiting", waitsBecause, nextTryAtMilliseconds: null, ...more });
const team = (bot: Partial<Bot>, delivery: Delivery | null = null, more: Partial<TeamWork> = {}): TeamWork => ({ isPaused: false, bots: [{ ...quietBot, ...bot }], queues: delivery ? [{ bot: 1, box: null, deliveries: [delivery] }] : [], limits: [], runsCheck: false, awakeSinceMilliseconds: 0, willCloseQuestion: () => false, ...more });
const limitUntil = (untilMilliseconds: number | null) => [{ agent: "claude", untilMilliseconds }];
const limited = (moment: "waits" | "soon" | "trying", untilMilliseconds: number | null) => waiting({ kind: "limit", untilMilliseconds, nextAtMilliseconds: now + hour }, { limit: { moment, untilMilliseconds } });
const atLimit = (moment: "waits" | "soon", untilMilliseconds: number): Delivery => ({ state: "arrived", waitsBecause: null, nextTryAtMilliseconds: null, limit: { moment, untilMilliseconds } });
const asking: Partial<Bot> = { state: { kind: "asking" } };
const closes: Partial<TeamWork> = { willCloseQuestion: (bot) => bot === 1 };
const touched: Partial<TeamWork> = { bots: [{ ...quietBot, ...asking }, { ...quietBot, id: 2 }] };
const running: Partial<Bot> = { turn: { kind: "running", doing: null } };

const cases: readonly (readonly [string, boolean, TeamWork])[] = [
  ["a bot in a turn", true, team(running)],
  ["a bot in a turn while the team is paused", true, team(running, null, { isPaused: true })],
  ["a command in the background", true, team({ background: background(now - longestBackground + 1) })],
  ["a command in the background for an hour", false, team({ background: background(now - longestBackground) })],
  ["a Check of a card", true, team({}, null, { runsCheck: true })],
  ["a message that goes now", true, team({}, waiting(null))],
  ["a message for a bot that opens", true, team({ state: { kind: "opening" } }, waiting({ kind: "botStarting" }))],
  ["a message for a bot that asks something when it opens", false, team({ state: { kind: "asking" } }, waiting({ kind: "botStarting" }))],
  ["a message for a bot that didn't start", false, team({ state: { kind: "notStarted" } }, waiting({ kind: "botStarting" }))],
  ["a message being sent", true, team({}, { state: "sending", waitsBecause: null, nextTryAtMilliseconds: null })],
  ["a message that waits for another try", true, team({}, { state: "arrived", waitsBecause: null, nextTryAtMilliseconds: now + hour })],
  ["a message that arrived and waits for nothing", false, team({}, { state: "arrived", waitsBecause: null, nextTryAtMilliseconds: null })],
  ["a message in doubt", false, team({}, { state: "unconfirmed", waitsBecause: null, nextTryAtMilliseconds: null })],
  ["a message before its hour", true, team({}, waiting({ kind: "tooEarly", untilMilliseconds: now + hour }))],
  ["a pair that reached its limit", true, team({}, waiting({ kind: "limitOfPair", untilMilliseconds: now + hour }))],
  ["a turn of another bot in a room", true, team({}, waiting({ kind: "waitsTurn", for: 2, untilMilliseconds: now + 1000 }))],
  ["a change of model that goes first", true, team({}, waiting({ kind: "modelChange", untilMilliseconds: now + 1000 }))],
  ["a turn in a room that doesn't count", false, team({}, waiting({ kind: "waitsTurn", for: 2, untilMilliseconds: null }))],
  ["a message for a paused team", false, team({}, waiting({ kind: "paused" }), { isPaused: true })],
  ["another try of a paused team", false, team({}, { state: "arrived", waitsBecause: null, nextTryAtMilliseconds: now + hour }, { isPaused: true })],
  ["a message for a bot that is off", false, team({ state: { kind: "off", reason: null } as Bot["state"] }, waiting({ kind: "botOff" }))],
  ["a question of the bot", false, team({ state: { kind: "asking" } }, waiting({ kind: "questionOpen" }))],
  ["a message box that may have text", false, team({}, waiting({ kind: "boxMayHaveText", because: "typed text" }))],
  ["another try behind a message box that may have text", false, team({}, null, { queues: [{ bot: 1, box: {}, deliveries: [{ state: "arrived", waitsBecause: null, nextTryAtMilliseconds: now + hour }] }] })],
  ["two turns that failed", false, team({}, waiting({ kind: "twoFailedTurns" }))],
  ["a pair that is held", false, team({}, waiting({ kind: "pairHeld", sinceMilliseconds: now }))],
  ["a message behind another one", false, team({}, waiting({ kind: "inLine" }))],
  ["a message behind a limit with an hour", true, team({}, limited("waits", now + longestLimit))],
  ["a message behind a limit that ends after a day", false, team({}, limited("waits", now + longestLimit + 1))],
  ["a message behind a limit without an hour", false, team({}, limited("waits", null))],
  ["a message just after the end of a limit", true, team({}, limited("soon", null))],
  ["a message that tries after a limit", true, team({}, limited("trying", null))],
  ["a limit of the account with an hour", true, team({}, null, { limits: limitUntil(now + hour) })],
  ["a limit of the account that ends after a day", false, team({}, null, { limits: limitUntil(now + longestLimit + 1) })],
  ["a limit of the account without an hour", false, team({}, null, { limits: limitUntil(null) })],
  ["a limit of the account while the team is paused", false, team({}, null, { limits: limitUntil(now + hour), isPaused: true })],
  ["a limit of the account with every bot off", false, team({ state: { kind: "off", reason: null } as Bot["state"] }, null, { limits: limitUntil(now + hour) })],
  ["a limit of the account of another agent", false, team({ agent: "other" }, null, { limits: limitUntil(now + hour) })],
  ["the question about a limit that the app closes after the hour", true, team(asking, atLimit("waits", now + hour), closes)],
  ["the question about a limit in the minutes after the hour", true, team(asking, atLimit("soon", now - 60_000), { ...closes, limits: limitUntil(now - 60_000) })],
  ["the question about a limit that ends after a day", false, team(asking, atLimit("waits", now + longestLimit + 1), closes)],
  ["the question about a limit while the team is paused", false, team(asking, atLimit("waits", now + hour), { ...closes, isPaused: true })],
  ["the question about a limit that the user has to answer", false, team(asking, atLimit("waits", now + hour), { limits: limitUntil(now + hour) })],
  ["an old hour of a question of the user, with another bot ready,", false, team({}, atLimit("soon", now - 1), { ...touched, limits: limitUntil(now - 1) })],
  ["a message that should have gone an hour ago", false, team({}, atLimit("soon", now - longestOverdue))],
  ["a try that should have gone an hour ago", false, team({}, { state: "arrived", waitsBecause: null, nextTryAtMilliseconds: now - longestOverdue })],
  ["a message whose hour passed while the computer slept", true, team({}, atLimit("soon", now - longestOverdue), { awakeSinceMilliseconds: now - 1000 })],
  ["nothing to do", false, team({})],
];
cases.forEach(([title, expected, work]) => test(`${title} ${expected ? "keeps" : "doesn't keep"} the computer awake`, () => assert.equal(needsAwake(work, now), expected)));

function world() {
  const state = { time: 0, isNeeded: true as boolean | "unreadable", battery: null as Battery | null, fails: false as boolean | "throws", changes: 0 };
  const requests: { readonly at: number; isReleased: boolean; readonly end: (how: "ended" | "failed") => void }[] = [];
  const batteryReads: number[] = [];
  const problems: string[] = [];
  let next: (() => void) | null = null;
  const keeping = createKeepAwake({
    system: {
      request: () => {
        if (state.fails === "throws") throw new Error("no memory");
        const { promise, resolve } = Promise.withResolvers<"ended" | "failed">();
        const request = { at: state.time, isReleased: false, end: resolve };
        requests.push(request);
        if (state.fails) resolve("failed");
        return { ended: promise, release: () => void (request.isReleased = true) };
      },
      battery: async () => (batteryReads.push(state.time), state.battery),
    },
    needsAwake: () => {
      if (state.isNeeded === "unreadable") throw new Error("closed");
      return state.isNeeded;
    },
    now: () => state.time,
    after: (milliseconds, run) => {
      assert.equal(milliseconds, lookInterval);
      next = run;
      return () => void (next = null);
    },
    onChange: () => void (state.changes += 1),
    onProblem: (problem) => void problems.push(problem),
  });
  const pass = async (looks: number) => {
    for (let look = 0; look < looks; look += 1) {
      state.time += lookInterval;
      requests.filter(({ at }) => state.time - at >= 60_000).forEach(({ end }) => end("ended"));
      await setImmediate();
      next?.();
      await setImmediate();
    }
  };
  const start = async () => {
    keeping.start();
    await setImmediate();
  };
  return { state, requests, batteryReads, problems, keeping, pass, start, hasNext: () => next !== null };
}

test("a request is renewed before it ends, and the battery is read once a minute", async () => {
  const { requests, batteryReads, keeping, pass, start, state } = world();
  await start();
  await pass(8);
  assert.deepEqual(requests.map(({ at }) => at), [0, 30_000, 60_000, 90_000, 120_000]);
  assert.deepEqual(batteryReads, [0, 60_000, 120_000]);
  assert.deepEqual([keeping.view(), state.changes], [{ kind: "on" }, 1]);
});

test("without a reason nothing is asked and the battery isn't read", async () => {
  const { requests, batteryReads, keeping, pass, start, state } = world();
  state.isNeeded = false;
  await start();
  await pass(4);
  assert.deepEqual([requests, batteryReads, keeping.view()], [[], [], { kind: "off", because: "notNeeded" }]);
});

test("the requests end two minutes after the work", async () => {
  const { requests, keeping, pass, start, state } = world();
  await start();
  state.isNeeded = false;
  await pass(lingerMilliseconds / lookInterval - 1);
  assert.deepEqual(keeping.view(), { kind: "on" });
  await pass(1);
  assert.deepEqual(keeping.view(), { kind: "off", because: "notNeeded" });
  assert.ok(requests.filter(({ at }) => state.time - at < 60_000).every(({ isReleased }) => isReleased));
});

const batteries: readonly (readonly [string, Battery | null, "on" | "off"])[] = [
  ["below 20% in use", { isInUse: true, percent: 19 }, "off"],
  ["at 20% in use", { isInUse: true, percent: 20 }, "on"],
  ["below 20% while it charges", { isInUse: false, percent: 5 }, "on"],
  ["that can't be read", null, "on"],
];
batteries.forEach(([title, battery, kind]) => test(`a battery ${title} leaves it ${kind}`, async () => {
  const { requests, keeping, pass, start, state } = world();
  await start();
  state.battery = battery;
  await pass(4);
  assert.equal(keeping.view().kind, kind);
  assert.equal(requests.some(({ isReleased }) => isReleased), kind === "off");
}));

test("a low battery that charges again lets the server ask again", async () => {
  const { requests, keeping, pass, start, state } = world();
  state.battery = { isInUse: true, percent: 10 };
  await start();
  assert.deepEqual([requests, keeping.view()], [[], { kind: "off", because: "lowBattery" }]);
  state.battery = { isInUse: false, percent: 11 };
  await pass(4);
  assert.deepEqual([requests.length, keeping.view()], [1, { kind: "on" }]);
});

test("a request that fails is told once, tried again, and told again only after one that worked", async () => {
  const { requests, problems, keeping, pass, start, state } = world();
  state.fails = true;
  await start();
  await pass(3);
  assert.deepEqual([requests.length, problems, keeping.view()], [4, ["requestFailed"], { kind: "off", because: "failed" }]);
  state.fails = false;
  await pass(2);
  assert.deepEqual(keeping.view(), { kind: "on" });
  state.fails = true;
  await pass(6);
  assert.deepEqual(problems, ["requestFailed", "requestFailed"]);
});

test("a request that can't even begin stops nothing", async () => {
  const { problems, keeping, pass, start, state } = world();
  state.fails = "throws";
  await start();
  await pass(2);
  assert.deepEqual([problems, keeping.view()], [["requestFailed"], { kind: "off", because: "failed" }]);
  state.fails = false;
  await pass(2);
  assert.deepEqual(keeping.view(), { kind: "on" });
});

test("work that can't be read is told once and stops nothing", async () => {
  const { problems, keeping, pass, start, state, hasNext } = world();
  state.isNeeded = "unreadable";
  await start();
  await pass(2);
  assert.deepEqual([problems, keeping.view(), hasNext()], [["workNotRead"], { kind: "off", because: "notNeeded" }, true]);
});

test("a server that stops releases its requests and doesn't look again, also in the middle of a look", async () => {
  const { requests, keeping, pass, start, hasNext } = world();
  await start();
  await pass(2);
  keeping.stop();
  assert.deepEqual([requests.map(({ isReleased }) => isReleased), hasNext()], [[true, true], false]);
  const other = world();
  other.keeping.start();
  other.keeping.stop();
  await setImmediate();
  assert.deepEqual([other.requests, other.hasNext()], [[], false]);
});

const refuses = () => assert.fail("it looks at the work");

test("another system and a configuration that turns it off ask for nothing", () => {
  const views = [keepAwakeOf(true, refuses, refuses, "linux"), keepAwakeOf(false, refuses, refuses, "darwin"), keepAwakeOf(false, refuses, refuses, "linux")].map((keeping) => {
    keeping.start();
    keeping.stop();
    return keeping.view();
  });
  assert.deepEqual(views, [{ kind: "off", because: "otherSystem" }, { kind: "off", because: "turnedOff" }, { kind: "off", because: "otherSystem" }]);
});

function program(context: TestContext, script: string) {
  const folder = mkdtempSync(join(tmpdir(), "guild-awake-"));
  context.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, "program");
  writeFileSync(path, `#!/bin/sh\n${script.replaceAll("FOLDER", folder)}\n`);
  chmodSync(path, 0o755);
  return { path, output: join(folder, "output") };
}

test("the request has only the options that let the screen turn off, and ends with the server", async (context) => {
  const { path, output } = program(context, 'echo "$@" > FOLDER/output');
  assert.equal(await createMacAwake({ server: 4321, caffeinate: path }).request().ended, "ended");
  assert.equal(readFileSync(output, "utf8"), "-i -t 60 -w 4321\n");
});

test("a request that is released ends its own program", async (context) => {
  const { path } = program(context, "exec /bin/sleep 10");
  const begin = performance.now();
  const request = createMacAwake({ server: process.pid, caffeinate: path }).request();
  request.release();
  assert.equal(await request.ended, "ended");
  assert.ok(performance.now() - begin < 5000);
});

test("a program that is missing or refuses the request has failed", async (context) => {
  const { path } = program(context, "exit 1");
  const missing = createMacAwake({ server: 1, caffeinate: `${path}-missing` }).request();
  missing.release();
  assert.equal(await missing.ended, "failed");
  assert.equal(await createMacAwake({ server: 1, caffeinate: path }).request().ended, "failed");
});

test("the battery is read from the program of the system", async (context) => {
  const { path, output } = program(context, `echo "$@" > FOLDER/output\nprintf "Now drawing from 'Battery Power'\\n -InternalBattery-0 (id=1)\\t19%%; discharging; 1:02 remaining present: true\\n"`);
  assert.deepEqual(await createMacAwake({ server: 1, pmset: path }).battery(), { isInUse: true, percent: 19 });
  assert.equal(readFileSync(output, "utf8"), "-g batt\n");
  assert.equal(await createMacAwake({ server: 1, pmset: `${path}-missing` }).battery(), null);
  assert.deepEqual(batteryIn("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true\n"), { isInUse: false, percent: 100 });
  assert.equal(batteryIn("Now drawing from 'AC Power'\n"), null);
});
