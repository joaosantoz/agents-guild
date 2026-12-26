import assert from "node:assert/strict";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { UsageAnswer } from "../contract/usage.ts";
import { usageActionOf as asked, usageText } from "../server/command/usage-words.ts";
import { textOf as textOfAnswer } from "../server/command/words.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createUsageCommand } from "../server/core/team/usage-command.ts";
import { dayOf } from "../server/core/team/usage-days.ts";
import { localText, quarterOfAnHour, usagePeriodOf } from "../server/core/team/usage-period.ts";
import { createUsageView } from "../server/core/team/usage.ts";
import { usageActionOf } from "../server/http/usage-command.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { day, hour, noon, place, tokens } from "./usage-team.ts";

const minute = 60_000;
const textOf = (time: number | string): string => (typeof time === "string" ? time : localText(time));

async function command(context: TestContext) {
  const team = await place(context);
  const maple = team.add("maple");
  team.change(`insert into session (id, bot, opened_ms) values (1, ${maple}, 1)`);
  const started = team.start();
  const run = createUsageCommand({ usage: started.usage, store: team.team.usage, now: () => team.clock.now });
  const ofPeriod = async (from: number | string, to: number | string, session = 1) => {
    const answer = await run(session, { kind: "readUsage", period: { from: textOf(from), to: textOf(to) } });
    assert.ok(answer);
    return answer;
  };
  const inPeriod = async (from: number | string, to: number | string, session = 1) => {
    const answer = await ofPeriod(from, to, session);
    assert.ok(answer.kind === "usageOfPeriod", answer.kind === "refused" ? answer.reason : answer.kind);
    return answer;
  };
  const refusal = async (from: number | string, to: number | string) => {
    const answer = await ofPeriod(from, to);
    return answer.kind === "refused" ? answer.reason : answer.kind;
  };
  return { ...team, ...started, maple, run, inPeriod, refusal };
}

function inZone(context: TestContext, zone: string): void {
  const before = process.env["TZ"];
  context.after(() => {
    if (before === undefined) delete process.env["TZ"];
    else process.env["TZ"] = before;
  });
  process.env["TZ"] = zone;
}

test("a bot reads what the page shows of its own project, and a closed session reads nothing", async (context) => {
  const { add, answer, write, readAll, usage, run, change } = await command(context);
  const pebble = add("pebble", { project: 2 });
  change(`insert into session (id, bot, opened_ms) values (2, ${pebble}, 1)`);
  write("maple", "one", answer("a"), answer("b", { model: "model-b", at: noon - 3 * day }));
  write("pebble", "one", answer("c", { folder: "pebble", tokens: [7, 7, 7, 7] }));
  await readAll();
  for (const [session, project] of [[1, 1], [2, 2]] as const) {
    const { kind, timeZone, ...shown } = (await run(session, { kind: "readUsage", period: null })) as Extract<UsageAnswer, { kind: "usage" }>;
    assert.deepEqual([kind, timeZone, shown], ["usage", Intl.DateTimeFormat().resolvedOptions().timeZone, await usage.read(project)]);
    assert.equal(JSON.stringify(shown).includes(project === 1 ? "pebble" : "maple"), false);
  }
  const period = { from: "2026-12-24", to: "2026-12-25 12:00" };
  assert.match(JSON.stringify(await run(2, { kind: "readUsage", period })), /pebble/);
  assert.doesNotMatch(JSON.stringify(await run(2, { kind: "readUsage", period })), /maple/);
  change("update session set ended_ms = 2 where id = 1");
  assert.equal(await run(1, { kind: "readUsage", period: null }), null);
});

test("a period has its first quarter and not its last one, in whole numbers", async (context) => {
  const { answer, write, readAll, inPeriod } = await command(context);
  const start = noon - 5 * hour;
  write("maple", "one", ...[start - 1, start, start + quarterOfAnHour - 1, start + quarterOfAnHour, start + hour - 1, start + hour].map((at, index) => answer(`a${index}`, { at, tokens: [10 ** index, 0, 0, 1] })));
  await readAll();
  assert.deepEqual((await inPeriod(start, start + hour)).team, tokens(11_110, 0, 0, 4));
  assert.deepEqual((await inPeriod(start, start + quarterOfAnHour)).team, tokens(110, 0, 0, 2));
  assert.deepEqual((await inPeriod(start + 2 * hour, start + 3 * hour)).team, tokens(0, 0, 0, 0));
});

test("the quarters of a day have the sum of the day, also when the clock changes and an answer is read twice", async (context) => {
  inZone(context, "Europe/Lisbon");
  const { answer, write, readAll, clock, team, inPeriod } = await command(context);
  clock.now = new Date(2026, 11, 1).getTime();
  const days = [[2026, 2, 29], [2026, 9, 25], [2026, 9, 26]] as const;
  const lengths = days.map(([year, month, date]) => {
    const [from, to] = [new Date(year, month, date).getTime(), new Date(year, month, date + 1).getTime()];
    return { from, to, hours: (to - from) / hour };
  });
  assert.deepEqual(lengths.map(({ hours }) => hours), [23, 25, 24]);
  const lines = lengths.flatMap(({ from, to }) => Array.from({ length: (to - from) / (20 * minute) }, (_item, index) => answer(`${from}-${index}`, { at: from + index * 20 * minute, tokens: [1, 2, 3, index] })));
  write("maple", "one", ...lines, ...lines.slice(0, 50));
  write("maple", "two", ...lines.slice(20));
  await readAll();
  for (const { from, to, hours } of lengths) {
    const found = await inPeriod(dayOf(from), dayOf(to));
    const [ofDay] = team.usage.sums(1, dayOf(from), dayOf(to));
    assert.deepEqual([found.team, found.team.input], [ofDay?.tokens, hours * 3]);
  }
});

test("a period is known only after a good reading later than its end, and then it gives the same answer twice", async (context) => {
  const { answer, write, readAll, clock, inPeriod, add, maple } = await command(context);
  const path = ["maple", "one"] as const;
  write(...path, answer("a"));
  await readAll();
  const readAt = clock.now;
  clock.now = noon + 2 * hour;
  const early = await inPeriod(noon - 2 * hour, noon + hour);
  assert.deepEqual(early.bots, [{ use: { kind: "notKnown", bot: maple }, name: "maple", isRemoved: false, lastReadAtMilliseconds: readAt, agentsThatDoNotTell: [] }]);
  assert.match(usageText(early, []), new RegExp(`maple: not known, its last good reading is of ${localText(readAt)}`));
  write(...path, answer("a"), answer("b", { at: noon + hour - 1 }));
  await readAll();
  const first = await inPeriod(noon - 2 * hour, noon + hour);
  assert.deepEqual(first.team, tokens(2, 20, 200, 2000));
  write(...path, answer("a"), answer("b", { at: noon + hour - 1 }), answer("c", { at: noon + 2 * hour }));
  await readAll();
  assert.deepEqual(await inPeriod(noon - 2 * hour, noon + hour), first);
  add("devin", { agent: "devin" });
  const quiet = await inPeriod(noon - 2 * hour, noon + hour);
  assert.match(usageText(quiet, []), /without 1 bot not known[\s\S]*devin: not known, devin doesn't tell its tokens/);
  const shown = JSON.parse(usageText(quiet, ["--json"]));
  assert.deepEqual([shown.botsNotKnown, shown.bots.map(({ name, tokens: ofBot }: { name: string; tokens: unknown }) => [name, ofBot])], [1, [["maple", tokens(2, 20, 200, 2000)], ["devin", null]]]);
});

test("a removed bot whose last files weren't read is not known, and never left out in silence", async (context) => {
  const { answer, write, readAll, ends, clock, usage, team, maple } = await command(context);
  write("maple", "one", answer("a"));
  await readAll();
  clock.now = noon + 2 * hour;
  team.store.removeBot(maple, clock.now);
  const period = { fromMilliseconds: noon - 2 * hour, toMilliseconds: noon + hour, days: null };
  const usesNow = async () => {
    const found = await usage.readPeriod(1, period);
    return found.kind === "known" ? found.bots.map(({ use, isRemoved }) => [use.kind, isRemoved]) : found.kind;
  };
  // The question itself begins the reading that is missing.
  await ends(async () => assert.deepEqual(await usesNow(), [["notKnown", true]]));
  assert.deepEqual(await usesNow(), [["known", true]]);
});

test("a removed bot is not known also without tokens saved in the period, until its last reading or when it left before", async (context) => {
  const { add, answer, write, readAll, clock, team, maple, inPeriod, change } = await command(context);
  const pebble = add("pebble");
  const early = answer("a", { at: noon - 5 * hour });
  write("maple", "one", early);
  write("pebble", "one", answer("b", { at: noon - hour, folder: "pebble" }));
  await readAll();
  write("maple", "one", early, answer("c", { at: noon + hour / 2, usage: { input_tokens: "many" } }));
  clock.now = noon + 2 * hour;
  team.store.removeBot(maple, clock.now);
  change(`insert into session (id, bot, opened_ms) values (3, ${pebble}, 1)`);
  await readAll();
  const [from, to] = [noon - 2 * hour, noon + hour];
  const unread = await inPeriod(from, to, 3);
  assert.deepEqual(unread.bots.map(({ name, isRemoved, use }) => [name, isRemoved, use.kind]), [["pebble", false, "known"], ["maple", true, "notKnown"]]);
  assert.match(usageText(unread, []), /without 1 bot not known[\s\S]*maple \(removed\): not known/);
  assert.equal(JSON.parse(usageText(unread, ["--json"])).botsNotKnown, 1);
  clock.now += hour;
  assert.deepEqual((await inPeriod(noon + 2 * hour, noon + 3 * hour, 3)).bots.map(({ name }) => name), ["pebble"]);
  write("maple", "one", early, answer("c", { at: noon + hour / 2, tokens: [5000, 0, 0, 0] }));
  await readAll();
  assert.deepEqual((await inPeriod(from, to, 3)).team, tokens(5001, 10, 100, 1000));
  assert.deepEqual((await inPeriod(from, noon, 3)).bots.map(({ name }) => name), ["pebble"]);
  clock.now += hour;
  assert.deepEqual((await inPeriod(noon + hour, noon + 3 * hour + quarterOfAnHour, 3)).bots.map(({ name, use }) => [name, use.kind]), [["pebble", "notKnown"]]);
});

test("an hour that isn't at a quarter, doesn't exist, is in the future or is the wrong way round is refused", (context) => {
  inZone(context, "Europe/Lisbon");
  const now = new Date(2026, 11, 25, 12, 7).getTime();
  const reasonOf = (from: string, to = "2026-12-25 12:00") => {
    const found = usagePeriodOf({ from, to }, now);
    return found.kind === "refused" ? found.reason : found.kind;
  };
  assert.equal(reasonOf("2026-12-25 06:15"), "period");
  assert.equal(reasonOf("2026-12-25T06:15"), "period");
  assert.match(reasonOf("2026-12-25 06:07"), /The nearest are 2026-12-25 06:00 or 2026-12-25 06:15\.$/);
  assert.match(reasonOf("2026-12-24 23:50"), /The nearest are 2026-12-24 23:45 or the next day at 00:00\.$/);
  assert.match(reasonOf("2026-12-24", "2026-12-25 12:15"), /^--to is in the future\. On the server it is 2026-12-25 12:07\.$/);
  for (const from of ["2026-12-25 12:00", "2026-12-25 11:45"]) assert.match(reasonOf(from, "2026-12-25 11:45"), /^--from has to be before --to/);
  for (const wrong of ["", "yesterday", "2026-02-30", "2026-13-01", "2026-12-25 6:15", "2026-12-25 06:15Z", "2026-12-25 06:15:00"]) assert.match(reasonOf(wrong), /^--from isn't a day or an hour/, wrong);
  for (const clock of ["24:00", "06:60"]) assert.match(reasonOf(`2026-12-24 ${clock}`), /an hour that doesn't exist/);
  assert.match(reasonOf("2026-03-29 01:15"), /the clock of the server went forward/);
  for (const twice of ["2026-10-25 01:00", "2026-10-25 01:45"]) assert.match(reasonOf(twice), /came twice/);
  for (const once of ["2026-10-25 00:45", "2026-10-25 02:00", "2026-10-25"]) assert.equal(reasonOf(once), "period", once);
});

test("before the first quarter only whole days are known, and before the first answer nothing is", async (context) => {
  const { answer, write, readAll, change, inPeriod, refusal } = await command(context);
  write("maple", "one", answer("a", { at: noon - 3 * day }), answer("b", { at: noon - hour }));
  await readAll();
  const since = noon - 2 * hour;
  change(`insert into usage_quarter_start (id, start_ms) values (1, ${since}); delete from usage_quarter where start_ms < ${since}`);
  assert.match(await refusal(since - quarterOfAnHour, noon), new RegExp(`^Not known: before ${localText(since)} the app has only the tokens of whole days`));
  assert.match(await refusal("2026-12-22", "2026-12-23 06:00"), /^Not known/);
  assert.deepEqual((await inPeriod("2026-12-22", "2026-12-23")).team, tokens(1, 10, 100, 1000));
  assert.deepEqual((await inPeriod("2026-12-22", "2026-12-25")).team, tokens(1, 10, 100, 1000));
  assert.deepEqual((await inPeriod(since, noon)).team, tokens(1, 10, 100, 1000));
  assert.equal(await refusal("2026-12-20", "2026-12-22"), "Not known: the first answer that the app found is of 2026-12-22.");
});

test("the migration keeps the days, and says from when the quarters are known only if there are answers", async (context) => {
  const all = readMigrations();
  const before = all.slice(0, all.findIndex(({ sql }) => sql.includes("usage_quarter")));
  for (const hasAnswers of [false, true]) {
    const folder = join(temporaryFolder(context), "team");
    const open = (migrations = all) => openTeam({ rules: deliveryRules, folder, now: () => noon, migrations });
    await (await open(before)).close();
    if (hasAnswers) writeIn(`${folder}/team.db`, `insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into bot (id, project, name, agent, folder, description, created_ms) values (1, 1, 'maple', 'claude', '/maple', '', 1);
      insert into usage_file (id, path, bot) values (1, '/one', 1); insert into usage_day values (1, '2026-12-24', 'model-a', 1, 2, 3, 4)`);
    const begun = Date.now();
    const team = await open();
    const since = team.usage.quartersSince();
    if (hasAnswers) assert.ok(since !== null && since % quarterOfAnHour === 0 && since > begun && since <= Date.now() + quarterOfAnHour);
    else assert.equal(since, null);
    await team.close();
    assert.deepEqual(rowsIn(`${folder}/team.db`, "select day, output from usage_day"), hasAnswers ? [["2026-12-24", 4]] : []);
  }
});

test("the request has no place for a project, and the words of a bot neither", () => {
  assert.deepEqual(usageActionOf({ kind: "readUsage", period: null }), { kind: "readUsage", period: null });
  const period = { from: "2026-12-24", to: "2026-12-25" };
  assert.deepEqual(usageActionOf({ kind: "readUsage", period }), { kind: "readUsage", period });
  for (const wrong of [null, { kind: "readUsage" }, { kind: "readUsage", period: null, project: 2 }, { kind: "readUsage", period: { ...period, project: 2 } }, { kind: "readUsage", period: { from: 1, to: "2026-12-25" } }, { kind: "readUsage", period: {} }]) assert.equal(usageActionOf(wrong), null, JSON.stringify(wrong));
  assert.deepEqual(asked(["--from", "2026-12-24", "--to", "2026-12-25", "--json"]), { kind: "readUsage", period });
  for (const wrong of [["--project", "2"], ["--from", "2026-12-24"], ["--json", "--json"], ["--help"], ["--from", "2026-12-24", "--to", "2026-12-25", "2"]]) assert.equal(asked(wrong), null, wrong.join(" "));
});

test("what isn't known is null for a program and said in words for a person, never zero", () => {
  const base = { kind: "usage", timeZone: "UTC", nowMilliseconds: noon } as const;
  const limits = [
    { agent: "claude", kind: "read", readAtMilliseconds: noon - 2 * hour, limits: [{ limit: { kind: "session" }, usedPercent: 40.9, resetsAtMilliseconds: noon + hour }, { limit: { kind: "week" }, usedPercent: 90, resetsAtMilliseconds: noon - 1 }, { limit: { kind: "weekOfModel", model: "model-a" }, usedPercent: null, resetsAtMilliseconds: null }] },
    { agent: "devin", kind: "notTold" },
  ] as const;
  const answer: UsageAnswer = {
    ...base, limits,
    usage: { kind: "ready", readAtMilliseconds: noon, today: { kind: "notKnown", firstDay: "2026-12-25" }, lastSevenDays: { kind: "known", firstDay: "2026-12-19", team: tokens(1, 2, 3, 4), bots: [{ kind: "known", bot: 1, tokens: tokens(1, 2, 3, 4), models: [{ model: "model\n-a", tokens: tokens(1, 2, 3, 4) }] }, { kind: "notKnown", bot: 2 }] }, allTime: { kind: "noAnswers" },
      bots: [{ bot: 1, name: "maple", isRemoved: false, reading: { kind: "old", readAtMilliseconds: noon }, agentsThatDoNotTell: [] }, { bot: 2, name: "pebble", isRemoved: false, reading: { kind: "notTold" }, agentsThatDoNotTell: ["devin"] }] },
  };
  const program = JSON.parse(usageText(answer, ["--json"]));
  assert.deepEqual([program.today.team, program.today.botsNotKnown, program.lastSevenDays.team, program.allTime.bots.map((bot: { tokens: unknown }) => bot.tokens)], [null, 2, tokens(1, 2, 3, 4), [tokens(0, 0, 0, 0), null]]);
  assert.deepEqual(program.limits.map((one: { limits: readonly { usedPercent: number | null; isAtLeast: boolean }[] | null }) => one.limits?.map(({ usedPercent, isAtLeast }) => [usedPercent, isAtLeast]) ?? null), [[[40, true], [null, false], [null, false]], null]);
  const text = usageText(answer, []);
  for (const part of [/Today, since 2026-12-25\n {2}All the bots: not known/, /input 3, output 4, cached 3, total 10, without 1 bot not known/, / {4}model -a: input 3/, /pebble: not known, devin doesn't tell its tokens/, /Session: at least 40% used, resets at /, /Week: not known, reset at /, /Week, model-a: not known\n/, /devin: not known, it doesn't tell its limits/]) assert.match(text, part);
  const first = { ...base, limits: [], usage: { kind: "firstReading" } } as const;
  const strange = { ...first, limits: [{ agent: "a\u202e\u009b\u2028\u{1f600}é", kind: "notTold" }] } as const;
  assert.deepEqual([JSON.parse(textOfAnswer(strange, ["--json"])).limits[0].agent, /^[ -~]+$/.test(textOfAnswer(strange, ["--json"]))], [strange.limits[0].agent, true]);
  assert.deepEqual([JSON.parse(usageText(first, ["--json"])).today, usageText(first, []).startsWith("Not known yet")], [null, true]);
});

test("the command answers in the terminal of a bot, and its help shows it", async (context) => {
  const team = await teamIn(context, undefined, undefined, undefined, ({ usage: store }) => {
    const reader = { start: () => undefined, stop: () => undefined, ask: () => undefined, limitsRead: async () => undefined, revision: () => "", hasFailed: () => false, keepFilesOf: async () => undefined, problemOfLimits: () => null };
    return createUsageCommand({ usage: createUsageView({ store, reader, sources: new Map([["claude", {}]]), now: () => noon }), store, now: () => noon });
  });
  writeIn(team.path, sessions);
  team.usage.save("/one", 2, null, [{ id: "a", model: "model-a", tokens: tokens(1, 2, 3, 4), day: dayOf(noon - hour), quarterMilliseconds: noon - hour }]);
  team.usage.save("/two", 4, null, [{ id: "b", model: "model-b", tokens: tokens(9, 9, 9, 9), day: dayOf(noon - hour), quarterMilliseconds: noon - hour }]);
  team.usage.saveReadings(new Map([1, 2, 3, 4].map((bot) => [bot, noon])));
  const all = await runAs(team, "t1", ["usage"]);
  assert.deepEqual([all.code, /bay: input 3, output 4, cached 3, total 10/.test(all.output), /elm|model-b/.test(all.output)], [0, true, false]);
  const period = ["usage", "--from", localText(noon - hour), "--to", localText(noon), "--json"];
  const twice = [await runAs(team, "t1", period), await runAs(team, "t1", period)];
  assert.deepEqual(twice[0], twice[1]);
  assert.deepEqual(JSON.parse(twice[0]?.output ?? "").team, tokens(1, 2, 3, 4));
  assert.equal((await runAs(team, "t1", ["usage", "--from", "2026-12-25 06:07", "--to", "2026-12-25"])).code, 1);
  assert.match((await runAs(team, "t1", ["usage", "--project", "2"])).errors, /guild usage --from TIME --to TIME/);
  assert.match((await runAs(team, "t1", [])).errors, /guild usage/);
  assert.deepEqual([...new Set(team.log)], ["guild readUsage: usage", "guild readUsage: usageOfPeriod", "guild readUsage: refused"]);
});
