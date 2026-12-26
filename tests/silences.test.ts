import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Silence } from "../server/core/ports/silences.ts";
import { createInboxLines } from "../server/core/team/inbox-lines.ts";
import { followSilences, longestSilence, lookForSilenceEvery, type SilencesOptions, type TeamInSilence, textOfSilence } from "../server/core/team/silences.ts";
import { place } from "./bot-start-world.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

type Seen = TeamInSilence["bots"][number];

const minute = 60_000;
const running: Seen = { id: 1, state: { kind: "ready" }, turn: { kind: "running", doing: "command" }, background: { kind: "known", total: 0, works: [], keys: [] }, permissions: { open: null }, questions: { open: null } };
const noQueue: TeamInSilence["queue"] = { pause: null, bots: [], limits: [] };
const card = { starter: 2, bot: "ant", card: "ONE-7" };

function world(changes: Partial<SilencesOptions> = {}) {
  const seen = { bots: [running] as readonly Seen[], queue: noQueue, progress: "a" as string | null, isConnected: true };
  const clock = { now: 1_000_000_000 };
  const saved = new Map<number, Silence>();
  const notices: string[] = [];
  const errors: unknown[] = [];
  let run: (() => void) | null = null;
  const store: SilencesOptions["store"] = { all: () => [...saved.values()], cardOf: () => card, save: (silence, notice) => void (saved.set(silence.bot, silence), notice && notices.push(`${notice.bot} ${notice.text}`)), forget: (bot) => void saved.delete(bot) };
  const open = () => {
    const silences = followSilences({
      store, team: () => seen, progressOf: () => seen.progress, isConnected: () => seen.isConnected, now: () => clock.now, onTold: () => undefined, onChange: () => undefined, onError: (error) => void errors.push(error),
      after: (_milliseconds, next) => ((run = next), () => void (run = null)), ...changes,
    });
    silences.start();
    return silences;
  };
  let silences = open();
  const pass = (minutes: number) => Array.from({ length: minutes }).forEach(() => {
    clock.now += lookForSilenceEvery;
    run?.();
  });
  const sleep = (milliseconds: number) => {
    clock.now += milliseconds;
    run?.();
  };
  const restart = () => {
    silences.stop();
    silences = open();
  };
  return { seen, clock, saved, notices, errors, pass, sleep, restart, view: () => silences.view().map(({ bot }) => bot) };
}

test("one notice at 20 minutes, none before, and none again in the same silence", () => {
  const { pass, notices, view, clock, saved } = world();
  pass(20);
  assert.deepEqual([notices, view()], [[], []]);
  pass(1);
  assert.deepEqual([notices.length, view()], [1, [1]]);
  assert.equal(saved.get(1)?.sinceMilliseconds, clock.now - longestSilence);
  pass(100);
  assert.equal(notices.length, 1);
});

test("a new line or the end of the turn removes it at once, and another silence tells again", () => {
  const { seen, pass, notices, saved, view } = world();
  pass(21);
  seen.progress = "b";
  assert.deepEqual(view(), []);
  pass(1);
  assert.equal(saved.size, 0);
  pass(20);
  assert.deepEqual([notices.length, view()], [2, [1]]);
  seen.bots = [{ ...running, turn: { kind: "none" } }];
  assert.deepEqual(view(), []);
  pass(1);
  assert.equal(saved.size, 0);
});

test("a bot that waits for something else gets none, and its count starts again", () => {
  const cases: Readonly<Record<string, Partial<{ bot: Partial<Seen>; queue: Partial<TeamInSilence["queue"]> }>>> = {
    background: { bot: { background: { kind: "known", total: 1, works: [], keys: ["x"] } } },
    question: { bot: { questions: { open: {} } } },
    permission: { bot: { permissions: { open: {} } } },
    "question of the terminal": { bot: { state: { kind: "asking" } } },
    paused: { queue: { pause: {} } },
    "limit of the agent": { queue: { limits: [{ bots: [1] }] } },
    "limit of the message": { queue: { bots: [{ bot: 1, deliveries: [{ limit: {} }] }] } },
  };
  for (const [name, { bot = {}, queue = {} }] of Object.entries(cases)) {
    const { seen, pass, notices } = world();
    pass(15);
    Object.assign(seen, { bots: [{ ...running, ...bot }], queue: { ...noQueue, ...queue } });
    pass(60);
    Object.assign(seen, { bots: [running], queue: noQueue });
    pass(20);
    assert.equal(notices.length, 0, name);
    pass(1);
    assert.equal(notices.length, 1, name);
  }
});

test("a conversation that can't be followed holds the count, and never makes a notice", () => {
  const { seen, pass, notices } = world();
  pass(15);
  seen.progress = null;
  pass(60);
  seen.progress = "a";
  pass(5);
  assert.equal(notices.length, 0);
  pass(1);
  assert.equal(notices.length, 1);
  const other = world();
  other.seen.bots = [{ ...running, background: { kind: "notKnown" } }];
  other.pass(100);
  assert.equal(other.notices.length, 0);
});

test("the sleep of the computer, the time without hc and a restart make no false notice", () => {
  const { seen, pass, sleep, restart, notices, view } = world();
  pass(10);
  sleep(8 * 60 * minute);
  assert.equal(notices.length, 0);
  seen.isConnected = false;
  pass(60);
  seen.isConnected = true;
  pass(1);
  assert.equal(notices.length, 0);
  restart();
  pass(20);
  assert.equal(notices.length, 0);
  pass(1);
  assert.equal(notices.length, 1);
  restart();
  assert.deepEqual(view(), [1]);
  seen.progress = null;
  pass(1);
  assert.deepEqual(view(), []);
  seen.progress = "a";
  pass(60);
  assert.deepEqual([notices.length, view()], [1, [1]]);
});

test("without a card of another bot only the Inbox tells it, and an error reaches only the log", () => {
  const saved: unknown[] = [];
  const alone = world({ store: { all: () => [], cardOf: () => null, save: (...given) => void saved.push(given[1]), forget: () => undefined } });
  alone.pass(21);
  assert.deepEqual([saved, alone.view()], [[null], [1]]);
  const broken = world({ store: { all: () => [], cardOf: () => assert.fail("no database"), save: () => undefined, forget: () => undefined } });
  broken.pass(22);
  assert.ok(broken.errors.length > 0);
});

test("the message says the card, the time and the last step, and never that the bot is stuck", () => {
  const text = textOfSilence(card, "command");
  assert.match(text, /^ant works on ONE-7, .* nothing new for 20 minutes\. .* it ran a command\./);
  assert.doesNotMatch(text, /stuck/);
  assert.match(textOfSilence(card, null), /doesn't know the last thing/);
});

test("the message goes to the bot that started the card of the turn that runs, and the row outlives a restart", async (context: TestContext) => {
  const { path, team, create, started, arrive, startByUser, restart } = await place(context);
  assert.equal(team().silences.cardOf(1), null);
  const run = started(create());
  assert.equal(team().silences.cardOf(1), null);
  arrive(run);
  assert.deepEqual(team().silences.cardOf(1), { starter: 2, bot: "maple", card: "ONE-1" });
  writeIn(path, "update bot set is_on = 0, pinned_ms = null, archived_ms = 5 where id = 2");
  assert.equal(team().silences.cardOf(1), null);
  writeIn(path, "update bot set archived_ms = null, is_on = 1 where id = 2");
  const silence = { bot: 1, progress: "p", sinceMilliseconds: 5, doing: "command" } as const;
  team().silences.save(silence, { bot: 2, text: "nothing new" }, 9);
  assert.deepEqual(rowsIn(path, "select delivery.bot, message.author, delivery.state from delivery join message on message.id = delivery.message where message.text = 'nothing new'"), [[2, "app", "waiting"]]);
  await restart();
  assert.deepEqual(team().silences.all(), [silence]);
  team().silences.forget(1);
  assert.deepEqual(team().silences.all(), []);
  arrive(startByUser(create({ bot: 3 })));
  assert.equal(team().silences.cardOf(3), null);
});

test("the Inbox has one line for the silence, without how far the conversation was read", () => {
  const read = createInboxLines({
    store: { calls: () => [], questions: () => [], pendingChecks: () => [], troubles: () => ({ ended: [], off: [], pairs: [], longWaits: [] }) }, waits: { waiting: () => [], endedWaits: () => [] },
    user: null, isConnected: () => true, agents: () => [], now: () => 9, silences: () => [{ bot: 1, progress: "SECRET", sinceMilliseconds: 5, doing: null }],
  });
  assert.deepEqual(read({ bots: [], queue: { bots: [] } }).lines, [{ kind: "silent", bot: 1, sinceMilliseconds: 5, doing: null }]);
});
