import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { createClaudeLimits } from "../server/adapters/claude/limits.ts";
import { createClaudeUsage } from "../server/adapters/claude/usage.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { UsageTokens } from "../server/core/ports/usage.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { dayBefore, dayOf } from "../server/core/team/usage-days.ts";
import { createUsageReader } from "../server/core/team/usage-reading.ts";
import { createUsageView } from "../server/core/team/usage.ts";
import { usageRoute } from "../server/http/usage.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const hour = 3_600_000;
const day = 24 * hour;
const noon = new Date(2026, 11, 25, 12).getTime();
const secret = "a text that nobody may see";

type Numbers = readonly [input: number, cacheWritten: number, cacheRead: number, output: number];
type Given = { readonly at?: number; readonly model?: string; readonly tokens?: Numbers; readonly usage?: unknown; readonly folder?: string };

const tokens = (...[input, cacheWritten, cacheRead, output]: Numbers): UsageTokens => ({ input, cacheWritten, cacheRead, output });
const usageOf = ([input, written, read, output]: Numbers) => ({ input_tokens: input, cache_creation_input_tokens: written, cache_read_input_tokens: read, output_tokens: output });
const textOf = (...lines: readonly unknown[]) => lines.map((line) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`).join("");

async function until(what: string, isDone: () => boolean): Promise<void> {
  const limit = Date.now() + 10_000;
  while (!isDone()) {
    assert.ok(Date.now() < limit, `waited too long for ${what}`);
    await pause(5);
  }
}

async function place(context: TestContext) {
  const root = temporaryFolder(context);
  const home = `${root}/home`;
  mkdirSync(home);
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: () => noon });
  context.after(team.close);
  const clock = { now: noon };
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  team.store.createProject({ name: "two", cardPrefix: "TWO" });
  const add = (name: string, { agent = "claude", folder = name, project = 1 } = {}) => {
    mkdirSync(`${root}/${folder}`, { recursive: true });
    const made = team.store.createBot({ project, name, agent, folder: `${root}/${folder}`, description: "", reusesFolder: true }, clock.now);
    assert.equal(made.kind, "created");
    return made.kind === "created" ? made.id : 0;
  };
  const answer = (id: string, { at = noon - hour, model = "model-a", tokens: numbers = [1, 10, 100, 1000], usage = usageOf(numbers), folder = "maple" }: Given = {}) => ({
    type: "assistant", timestamp: new Date(at).toISOString(), cwd: `${root}/${folder}`, message: { id, model, usage, content: [{ type: "text", text: secret }] },
  });
  const pathOf = (folder: string, name: string) => join(home, ".claude", "projects", `${root}/${folder}`.replace(/[^a-zA-Z0-9]/g, "-"), `${name}.jsonl`);
  const write = (folder: string, name: string, ...lines: readonly unknown[]) => {
    mkdirSync(dirname(pathOf(folder, name)), { recursive: true });
    writeFileSync(pathOf(folder, name), textOf(...lines));
    return pathOf(folder, name);
  };
  const errors: (readonly [number, unknown])[] = [];
  const start = () => {
    let changes = 0;
    const files = createClaudeUsage(home);
    const sources = new Map([["claude", { files, readLimits: createClaudeLimits(home) }]]);
    const waits: { readonly milliseconds: number; readonly run: () => void }[] = [];
    const reader = createUsageReader({
      store: team.usage, sources, now: () => clock.now, onChange: () => void (changes += 1), onError: (bot, error) => void errors.push([bot, error]),
      after: (milliseconds, run) => {
        if (milliseconds < 1000) setImmediate(run);
        else waits.push({ milliseconds, run });
        return () => undefined;
      },
    });
    context.after(reader.stop);
    const usage = createUsageView({ store: team.usage, reader, tells: (agent) => sources.has(agent), now: () => clock.now });
    const ends = async (run: () => unknown) => {
      const before = changes;
      await run();
      await until("the reading to end", () => changes >= before + 2);
    };
    const readAll = () => {
      clock.now += 61_000;
      return ends(reader.ask);
    };
    const view = async (project = 1) => {
      const found = await usage.read(project);
      assert.ok(found);
      return found;
    };
    const ready = async (project = 1) => {
      const { usage: found } = await view(project);
      assert.ok("bots" in found, found.kind);
      return found;
    };
    return { files, reader, usage, ends, readAll, view, ready, waits, changes: () => changes };
  };
  const database = `${root}/team/team.db`;
  return { root, home, team, clock, add, answer, write, pathOf, errors, start, rows: (sql: string) => rowsIn(database, sql), change: (sql: string) => writeIn(database, sql) };
}

type Ready = Awaited<ReturnType<ReturnType<Awaited<ReturnType<typeof place>>["start"]>["ready"]>>;
type Period = Ready["today"] | Ready["lastSevenDays"] | Ready["allTime"];
const known = (period: Period) => {
  assert.ok(period.kind === "known", period.kind);
  return period;
};
const ofBot = (period: Period, bot: number) => known(period).bots.find((found) => found.bot === bot);
const tokensOf = (period: Period, bot: number) => {
  const found = ofBot(period, bot);
  return found?.kind === "known" ? found.tokens : (found?.kind ?? null);
};

test("the totals are the ones of the conversation, and an answer with several lines or in two files counts once", async (context) => {
  const { add, answer, write, start } = await place(context);
  const maple = add("maple");
  write("maple", "one", { type: "user", message: { content: secret } }, answer("a"), answer("a"), { type: "user" }, answer("a"), answer("b", { tokens: [2, 20, 200, 2000] }));
  write("maple", "two", answer("b", { tokens: [2, 20, 200, 2000] }), answer("c", { tokens: [3, 30, 300, 3000], model: "model-b" }));
  const { readAll, ready } = start();
  await readAll();
  const { today, allTime, lastSevenDays } = await ready();
  assert.deepEqual([today, lastSevenDays, allTime].map((period) => tokensOf(period, maple)), Array.from({ length: 3 }, () => tokens(6, 60, 600, 6000)));
  assert.deepEqual(ofBot(today, maple), { kind: "known", bot: maple, tokens: tokens(6, 60, 600, 6000), models: [{ model: "model-a", tokens: tokens(3, 30, 300, 3000) }, { model: "model-b", tokens: tokens(3, 30, 300, 3000) }] });
  assert.equal((await ready()).kind, "ready");
});

test("the files of subagents count in the bot, and a conversation of another folder with the same name doesn't", async (context) => {
  const { add, answer, write, start } = await place(context);
  const maple = add("maple", { folder: "a-b" });
  write("a-b", "one", answer("a", { folder: "a-b" }));
  write("a-b", "one/subagents/agent-1", answer("b", { folder: "elsewhere" }));
  write("a-b", "two", answer("c", { folder: "a/b" }));
  write("a-b", "two/subagents/agent-1", answer("d", { folder: "a/b" }));
  write("a-b", "gone/subagents/agent-1", answer("e", { folder: "a-b" }));
  const { readAll, ready } = start();
  await readAll();
  assert.deepEqual(tokensOf((await ready()).today, maple), tokens(3, 30, 300, 3000));
});

test("only what is new is read, and a file that got shorter or was written again counts nothing twice", async (context) => {
  const { add, answer, write, pathOf, start, rows } = await place(context);
  const maple = add("maple");
  const path = write("maple", "one", answer("a"), answer("b"));
  const { readAll, ready } = start();
  const total = async () => tokensOf((await ready()).allTime, maple);
  await readAll();
  appendFileSync(path, textOf(answer("c")));
  await readAll();
  assert.deepEqual(await total(), tokens(3, 30, 300, 3000));
  write("maple", "one", answer("b"), answer("d"));
  await readAll();
  assert.deepEqual(await total(), tokens(4, 40, 400, 4000));
  write("maple", "one", answer("e"), answer("b"), answer("d"), answer("a"), answer("f"));
  await readAll();
  assert.deepEqual(await total(), tokens(6, 60, 600, 6000));
  rmSync(pathOf("maple", "one"));
  await readAll();
  assert.deepEqual(await total(), tokens(6, 60, 600, 6000));
  assert.deepEqual([(await ready()).bots[0]?.reading.kind, rows("select count(*) from usage_file")], ["read", [[1]]]);
});

test("a file that the agent deletes between the list and the reading isn't a failure", async (context) => {
  const { add, answer, write, start, clock } = await place(context);
  const maple = add("maple");
  const path = write("maple", "one", answer("a"));
  const { files, readAll, ready } = start();
  await readAll();
  rmSync(path);
  context.mock.method(files, "list", async () => [{ path, size: 1_000_000 }, { path: `${path}.new`, size: 5 }]);
  await readAll();
  const { bots, today } = await ready();
  assert.deepEqual([bots[0]?.reading, tokensOf(today, maple)], [{ kind: "read", readAtMilliseconds: clock.now }, tokens(1, 10, 100, 1000)]);
});

test("a large file is saved in parts with its position, and a reading that stopped goes on from there", async (context) => {
  const { add, answer, write, start, rows, team } = await place(context);
  const maple = add("maple");
  const long = { type: "user", text: "x".repeat(200_000) };
  write("maple", "one", ...Array.from({ length: 60 }, (_, index) => [answer(`a${index}`), long]).flat());
  const saved: number[] = [];
  const save = team.usage.save;
  const first = start();
  context.mock.method(team.usage, "save", (...given: Parameters<typeof save>) => {
    save(...given);
    saved.push(given[3].length);
    if (saved.length === 1) first.reader.stop();
  });
  first.reader.ask();
  await until("the first part", () => saved.length > 0);
  await pause(50);
  assert.equal(saved.length, 1);
  assert.deepEqual(rows("select count(*) from usage_answer"), [[saved[0]]]);
  assert.ok(Number(saved[0]) < 60);
  const second = start();
  await second.ends(async () => assert.equal((await second.view()).usage.kind, "firstReading"));
  assert.deepEqual(saved.reduce((sum, count) => sum + count), 60);
  assert.deepEqual(tokensOf((await second.ready()).allTime, maple), tokens(60, 600, 6000, 60_000));
});

test("a failure while saving leaves nothing of that part", async (context) => {
  const { add, answer, write, start, rows, change } = await place(context);
  const maple = add("maple");
  write("maple", "one", answer("a"), answer("b"));
  change("create trigger refuse before insert on usage_day begin select raise(abort, 'refused'); end");
  const { readAll, ready, view } = start();
  await readAll();
  assert.deepEqual(rows("select (select count(*) from usage_file), (select count(*) from usage_answer), (select count(*) from usage_day)"), [[0, 0, 0]]);
  assert.equal((await view()).usage.kind, "neverRead");
  change("drop trigger refuse");
  await readAll();
  assert.deepEqual(tokensOf((await ready()).allTime, maple), tokens(2, 20, 200, 2000));
});

test("an answer in a format that isn't known stops that file before it, and the next version reads on", async (context) => {
  const { add, answer, write, start, errors, clock } = await place(context);
  const [maple, pebble] = [add("maple"), add("pebble")];
  write("maple", "one", answer("a"));
  write("pebble", "one", answer("p", { folder: "pebble" }));
  const { readAll, ready } = start();
  await readAll();
  const readAt = clock.now;
  const wrong = [{ usage: {} }, { usage: { ...usageOf([1, 1, 1, 1]), output_tokens: "1" } }, { usage: { ...usageOf([1, 1, 1, 1]), input_tokens: -1 } }, { model: "" }];
  for (const given of wrong) {
    write("maple", "one", answer("a"), "not json \"assistant\"", '{"type":"assistant","message":{"id":"cut', answer("b"), answer("wrong", given), answer("c"));
    write("maple", "two", answer("d"));
    await readAll();
    const { bots, allTime, kind } = await ready();
    assert.equal(kind, "ready");
    assert.deepEqual(bots.map(({ reading }) => reading), [{ kind: "old", readAtMilliseconds: readAt }, { kind: "read", readAtMilliseconds: clock.now }]);
    assert.deepEqual([tokensOf(allTime, maple), tokensOf(allTime, pebble)], [tokens(3, 30, 300, 3000), tokens(1, 10, 100, 1000)]);
    assert.doesNotMatch(String(errors.map(([, error]) => error)), new RegExp(secret));
  }
  assert.equal(errors.length, 1);
  write("maple", "one", answer("a"), answer("b"), answer("wrong"), answer("c"));
  await readAll();
  const { bots, allTime } = await ready();
  assert.deepEqual([bots[0]?.reading.kind, tokensOf(allTime, maple)], ["read", tokens(5, 50, 500, 5000)]);
});

test("a message that the agent made up after a failed request isn't an answer", async (context) => {
  const { add, answer, write, start } = await place(context);
  const maple = add("maple");
  write("maple", "one", answer("a"), answer("not a message", { model: "<synthetic>", tokens: [0, 0, 0, 0] }));
  const { readAll, ready } = start();
  await readAll();
  const found = ofBot((await ready()).today, maple);
  assert.deepEqual(found?.kind === "known" && found.models.map(({ model }) => model), ["model-a"]);
});

test("files that can't be read keep the last numbers and their hour, and the other bots go on", { skip: process.getuid?.() === 0 && "root reads every file" }, async (context) => {
  const { add, answer, write, start, clock } = await place(context);
  const [maple, pebble] = [add("maple"), add("pebble")];
  const path = write("maple", "one", answer("a"));
  const other = write("pebble", "one", answer("p", { folder: "pebble" }));
  const { readAll, ready } = start();
  await readAll();
  const readAt = clock.now;
  appendFileSync(path, textOf(answer("b")));
  appendFileSync(other, textOf(answer("q", { folder: "pebble" })));
  chmodSync(path, 0);
  await readAll();
  const one = await ready();
  assert.deepEqual([one.kind, one.readAtMilliseconds, tokensOf(one.today, maple), tokensOf(one.today, pebble)], ["ready", clock.now, tokens(1, 10, 100, 1000), tokens(2, 20, 200, 2000)]);
  assert.deepEqual(one.bots.map(({ reading }) => reading), [{ kind: "old", readAtMilliseconds: readAt }, { kind: "read", readAtMilliseconds: clock.now }]);
  const lastGood = clock.now;
  appendFileSync(other, textOf(answer("r", { folder: "pebble" })));
  chmodSync(other, 0);
  await readAll();
  const both = await ready();
  assert.deepEqual([both.kind, both.readAtMilliseconds], ["old", lastGood]);
  clock.now += day;
  await readAll();
  assert.deepEqual([(await ready()).today, tokensOf((await ready()).lastSevenDays, maple)], [{ kind: "notKnown", firstDay: "2026-12-26" }, tokens(1, 10, 100, 1000)]);
  chmodSync(other, 0o600);
  await readAll();
  const next = await ready();
  assert.deepEqual([tokensOf(next.today, maple), tokensOf(next.today, pebble), known(next.today).team], ["notKnown", tokens(0, 0, 0, 0), tokens(0, 0, 0, 0)]);
  assert.deepEqual(known(next.today).bots.map(({ bot }) => bot), [pebble, maple]);
  chmodSync(path, 0o600);
});

test("a bot without a reading isn't zero, and neither is one that never could be read", { skip: process.getuid?.() === 0 && "root reads every file" }, async (context) => {
  const { add, answer, write, start } = await place(context);
  add("maple");
  const { readAll, ready, view, ends } = start();
  await ends(async () => assert.deepEqual((await view()).usage, { kind: "firstReading" }));
  assert.deepEqual([tokensOf((await ready()).today, 1), (await ready()).allTime], [tokens(0, 0, 0, 0), { kind: "noAnswers" }]);
  const pebble = add("pebble");
  assert.deepEqual([(await ready()).bots[1]?.reading, tokensOf((await ready()).today, pebble)], [{ kind: "notReadYet" }, "notKnown"]);
  chmodSync(write("pebble", "one", answer("p", { folder: "pebble" })), 0);
  await readAll();
  assert.deepEqual([(await ready()).bots[1]?.reading, tokensOf((await ready()).today, pebble)], [{ kind: "neverRead" }, "notKnown"]);
});

test("an agent that doesn't tell is not known, in the tokens and in the limits", async (context) => {
  const { add, answer, write, start } = await place(context);
  const [maple, pebble] = [add("maple"), add("pebble", { agent: "droid" })];
  write("maple", "one", answer("a"));
  const { readAll, ready, view } = start();
  await readAll();
  const { bots, today } = await ready();
  assert.deepEqual(bots[1], { bot: pebble, name: "pebble", isRemoved: false, reading: { kind: "notTold" }, agentsThatDoNotTell: ["droid"] });
  assert.deepEqual([tokensOf(today, pebble), known(today).team], ["notKnown", tokensOf(today, maple)]);
  assert.deepEqual((await view()).limits, [{ agent: "claude", kind: "nothingSaved" }, { agent: "droid", kind: "notTold" }]);
});

test("a bot that changed to an agent that doesn't tell keeps what is known, without a failure", async (context) => {
  const { add, answer, write, start, change, clock } = await place(context);
  const [maple, pebble] = [add("maple"), add("pebble")];
  write("maple", "one", answer("a", { at: noon + day }));
  const { readAll, ready } = start();
  await readAll();
  const readAtMilliseconds = clock.now;
  change("update bot set agent = 'devin' where id = 1");
  clock.now += day;
  await readAll();
  const { bots, today } = await ready();
  assert.deepEqual([bots[0]?.reading, bots[0]?.agentsThatDoNotTell], [{ kind: "read", readAtMilliseconds }, ["devin"]]);
  assert.deepEqual([tokensOf(today, maple), tokensOf(today, pebble)], [tokens(1, 10, 100, 1000), tokens(0, 0, 0, 0)]);
});

test("the sum of the team is the sum of its bots, with a removed one, and a new bot in its folder begins at zero", async (context) => {
  const { add, answer, write, start, team, clock } = await place(context);
  const [maple, pebble] = [add("maple"), add("pebble")];
  add("biscuit", { project: 2 });
  write("maple", "one", answer("a", { at: noon - 2 * day }));
  write("pebble", "one", answer("p", { folder: "pebble" }));
  write("biscuit", "one", answer("q", { folder: "biscuit" }));
  const { readAll, ready } = start();
  await readAll();
  const path = write("maple", "last", answer("b", { at: noon - 2 * day }));
  assert.equal(team.store.removeBot(maple, clock.now + 1), "removed");
  await readAll();
  const next = add("maple");
  appendFileSync(path, textOf(answer("c", { at: noon - 2 * day })));
  write("maple", "new", answer("d", { tokens: [5, 5, 5, 5] }));
  await readAll();
  const { bots, today, allTime } = await ready();
  assert.deepEqual(bots.map(({ bot, name, isRemoved }) => [bot, name, isRemoved]), [[maple, "maple", true], [pebble, "pebble", false], [next, "maple", false]]);
  assert.deepEqual(known(allTime).bots.map(({ bot }) => [bot, tokensOf(allTime, bot)]), [[maple, tokens(3, 30, 300, 3000)], [pebble, tokens(1, 10, 100, 1000)], [next, tokens(5, 5, 5, 5)]]);
  assert.deepEqual(known(allTime).team, tokens(9, 45, 405, 4005));
  assert.deepEqual(known(today).bots.map(({ bot }) => bot), [pebble, next]);
  assert.deepEqual(known((await ready(2)).allTime).team, tokens(1, 10, 100, 1000));
});

test("the highest input, cache written and output comes first, not the highest total", async (context) => {
  const { add, answer, write, start } = await place(context);
  const [maple, pebble, biscuit] = [add("maple"), add("pebble"), add("biscuit")];
  write("maple", "one", answer("a", { tokens: [1, 0, 1_000_000, 1] }), answer("b", { model: "model-b", tokens: [0, 9, 0, 0] }));
  write("pebble", "one", answer("p", { folder: "pebble", tokens: [0, 100, 0, 0] }));
  const { readAll, ready } = start();
  await readAll();
  const { today } = await ready();
  assert.deepEqual(known(today).bots.map(({ bot }) => bot), [pebble, maple, biscuit]);
  const found = ofBot(today, maple);
  assert.deepEqual(found?.kind === "known" && found.models.map(({ model }) => model), ["model-b", "model-a"]);
});

test("an answer belongs to the day of its hour, and the periods begin at midnight of this computer", async (context) => {
  const { add, answer, write, start, clock } = await place(context);
  const maple = add("maple");
  const midnight = new Date(2026, 11, 25).getTime();
  const week = new Date(2026, 11, 19).getTime();
  write("maple", "one", answer("a", { at: midnight }), answer("b", { at: midnight - 1 }), answer("b", { at: midnight }), answer("c", { at: week }), answer("d", { at: week - 1 }));
  const { readAll, ready } = start();
  await readAll();
  const { today, lastSevenDays, allTime } = await ready();
  assert.deepEqual([today, lastSevenDays, allTime].map((period) => [known(period).firstDay, known(period).team.input]), [["2026-12-25", 1], ["2026-12-19", 3], ["2026-12-18", 4]]);
  clock.now = new Date(2026, 11, 26).getTime();
  assert.equal(tokensOf((await ready()).lastSevenDays, maple) === "notKnown", false);
  assert.deepEqual((await ready()).today, { kind: "notKnown", firstDay: "2026-12-26" });
});

test("a change of time zone doesn't move the days that were saved", async (context) => {
  const before = process.env["TZ"];
  context.after(() => {
    if (before === undefined) delete process.env["TZ"];
    else process.env["TZ"] = before;
  });
  const { add, answer, write, start } = await place(context);
  add("maple");
  process.env["TZ"] = "Asia/Tokyo";
  const at = Date.parse("2026-12-24T16:00:00Z");
  const path = write("maple", "one", answer("a", { at }));
  const { readAll, ready } = start();
  await readAll();
  process.env["TZ"] = "America/Los_Angeles";
  assert.deepEqual([dayOf(at), known((await ready()).allTime).firstDay], ["2026-12-24", "2026-12-25"]);
  appendFileSync(path, textOf(answer("b", { at })));
  await readAll();
  assert.deepEqual([known((await ready()).allTime).firstDay, known((await ready()).allTime).team.input], ["2026-12-24", 2]);
  assert.equal(dayBefore(Date.parse("2026-11-04T20:00:00Z"), 6), "2026-10-29");
});

test("a reading begins when the page asks after a minute, and once a day without it", async (context) => {
  const { add, start, clock } = await place(context);
  add("maple");
  const { reader, view, ends, waits, changes } = start();
  reader.start();
  await ends(view);
  const after = changes();
  clock.now += 59_000;
  await view();
  await pause(30);
  assert.equal(changes(), after);
  waits[0]?.run();
  await pause(30);
  assert.deepEqual([changes(), waits.map(({ milliseconds }) => milliseconds)], [after, [60_000, 600_000]]);
  clock.now += day;
  const revision = reader.revision();
  await ends(() => waits[1]?.run());
  assert.notEqual(reader.revision(), revision);
});

const account = { accountUuid: "made-up-account", emailAddress: "maple@example.com" };
const limits = [
  { kind: "session", percent: 62.5, resets_at: "2026-12-25T14:00:00Z" },
  { kind: "weekly_all", percent: 100, resets_at: "2026-12-28T09:00:00Z", severity: "critical" },
  { kind: "weekly_scoped", percent: 3, resets_at: null, scope: { model: { display_name: "Fable" } } },
  { kind: "internal_name", percent: "4", resets_at: "never" },
];
const settings = (changed: Readonly<Record<string, unknown>> = {}) => ({ oauthAccount: account, primaryApiKey: "made-up-key", cachedUsageUtilization: { accountUuid: account.accountUuid, fetchedAtMs: noon - hour, utilization: { limits } }, ...changed });
const saved = {
  readAtMilliseconds: noon - hour,
  limits: [
    { limit: { kind: "session" }, usedPercent: 62.5, resetsAtMilliseconds: Date.parse("2026-12-25T14:00:00Z") },
    { limit: { kind: "week" }, usedPercent: 100, resetsAtMilliseconds: Date.parse("2026-12-28T09:00:00Z") },
    { limit: { kind: "weekOfModel", model: "Fable" }, usedPercent: 3, resetsAtMilliseconds: null },
    { limit: { kind: "other" }, usedPercent: null, resetsAtMilliseconds: null },
  ],
};

test("the limits keep the last good ones when the file can't be read, also after a restart, and another account erases them", async (context) => {
  const { add, home, start } = await place(context);
  add("maple");
  const path = `${home}/.claude.json`;
  const first = start();
  writeFileSync(path, "{");
  await first.readAll();
  assert.deepEqual((await first.view()).limits, [{ agent: "claude", kind: "neverRead" }]);
  writeFileSync(path, JSON.stringify(settings()));
  await first.readAll();
  assert.deepEqual((await first.view()).limits, [{ agent: "claude", kind: "read", ...saved }]);
  writeFileSync(path, JSON.stringify(settings()).slice(0, -20));
  const second = start();
  await second.ends(async () => assert.deepEqual((await second.view()).limits, [{ agent: "claude", kind: "old", ...saved }]));
  writeFileSync(path, JSON.stringify(settings({ oauthAccount: { ...account, accountUuid: "another" } })));
  await second.readAll();
  assert.deepEqual((await second.view()).limits, [{ agent: "claude", kind: "nothingSaved" }]);
  writeFileSync(path, "{");
  await second.readAll();
  assert.deepEqual((await second.view()).limits, [{ agent: "claude", kind: "neverRead" }]);
});

test("limits without an account, an hour or a list are the same as nothing saved", async (context) => {
  const { home } = await place(context);
  const read = createClaudeLimits(home);
  assert.deepEqual(await read(), { kind: "nothingSaved" });
  const cached = settings().cachedUsageUtilization;
  for (const changed of [{ oauthAccount: undefined }, { oauthAccount: undefined, cachedUsageUtilization: { ...cached, accountUuid: null } }, { cachedUsageUtilization: undefined }, { cachedUsageUtilization: { ...cached, fetchedAtMs: null } }, { cachedUsageUtilization: { ...cached, utilization: {} } }]) {
    writeFileSync(`${home}/.claude.json`, JSON.stringify(settings(changed)));
    assert.deepEqual(await read(), { kind: "nothingSaved" });
  }
});

test("no text of a conversation, account or key leaves the readings", async (context) => {
  const { add, answer, write, home, root, start, errors } = await place(context);
  add("maple");
  write("maple", "one", answer("a"), answer("wrong", { usage: { note: secret } }));
  const text = JSON.stringify(settings());
  const { readAll, usage } = start();
  const answers: string[] = [];
  for (const content of [text, text.slice(0, 120), text.slice(0, -30), `${text}}`]) {
    writeFileSync(`${home}/.claude.json`, content);
    await readAll();
    answers.push(JSON.stringify(await usageRoute(usage).answer({ parameters: {}, query: new URLSearchParams({ project: "1" }), body: null })));
  }
  const everything = [...answers, ...errors.map(([, error]) => String(error instanceof Error ? error.stack : error)), ...["team.db", "team.db-wal"].map((name) => readFileSync(`${root}/team/${name}`, "latin1"))].join("\n");
  assert.match(everything, /Fable/);
  for (const hidden of [secret, account.accountUuid, account.emailAddress, "made-up-key", "internal_name"]) assert.equal(everything.includes(hidden), false, hidden);
});

test("the route answers for a project, for none, and refuses one that doesn't exist", async (context) => {
  const { add, start } = await place(context);
  add("maple");
  const { usage, readAll } = start();
  await readAll();
  const ask = async (query: Readonly<Record<string, string>>) => usageRoute(usage).answer({ parameters: {}, query: new URLSearchParams(query), body: null });
  assert.equal((await ask({ project: "1" })).status, 200);
  assert.deepEqual((await ask({})).body, { nowMilliseconds: noon + 61_000, limits: [{ agent: "claude", kind: "nothingSaved" }], usage: { kind: "noProject" } });
  assert.deepEqual([(await ask({ project: "9" })).status, (await ask({ project: "x" })).status], [404, 404]);
  assert.equal((await usageRoute({ ...usage, read: () => Promise.reject(new Error(secret)) }).answer({ parameters: {}, query: new URLSearchParams(), body: null })).status, 503);
});
