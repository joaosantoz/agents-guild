import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { setImmediate as nextTurn } from "node:timers";
import { setImmediate, setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { copyBeforeMigration, copyDaily, tablesThatLoseRows } from "../server/adapters/sqlite/copies.ts";
import { migrationsFolder } from "../server/adapters/sqlite/migrations.ts";
import { tableWithFewerRows } from "../server/adapters/sqlite/rows.ts";
import { openTeam, waitAtMost, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { afterCopy, dayOf, firstCopyState, followDailyCopy, needsCopy, retryAfterMilliseconds, type CopyOutcome } from "../server/core/team/daily-copy.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

type Place = OpenTeam & { readonly folder: string; readonly copies: string; readonly path: string };

async function place(context: TestContext): Promise<Place> {
  const folder = join(temporaryFolder(context), "team");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(() => team.close().catch(() => undefined));
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  return { ...team, folder, copies: join(folder, "copies"), path: join(folder, "team.db") };
}

const messages = (count: number) => `with recursive number (n) as (select 1 union all select n + 1 from number where n < ${count}) insert into message (project, author, text, created_ms) select 1, 'user', hex(randomblob(500)), n from number`;
const days = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_item, index) => `2026-12-${String(first + index).padStart(2, "0")}`);
const nameOf = (day: string) => `team-${day}.db`;
const sources = (folder: URL, ending: string) => readdirSync(folder).filter((name) => name.endsWith(ending)).map((name) => readFileSync(new URL(name, folder), "utf8")).join("\n");

test("a copy is one private file with every row, also when it is made in the middle of writes", async (context) => {
  const { store, copies, path } = await place(context);
  writeIn(path, messages(5000));
  let writes = 0;
  const writing = setInterval(() => {
    writes += 1;
    store.createProject({ name: `late ${writes}`, cardPrefix: `L${writes}` });
  }, 1);
  context.after(() => clearInterval(writing));
  await setTimeout(20);
  const before = writes;
  assert.deepEqual(await store.copyDaily("2026-12-24"), { kind: "made", keptOldCopiesBecause: null });
  clearInterval(writing);
  const copy = join(copies, nameOf("2026-12-24"));
  assert.equal(statSync(copy).mode & 0o777, 0o600);
  assert.deepEqual(rowsIn(copy, "pragma journal_mode"), [["delete"]]);
  assert.deepEqual(rowsIn(copy, "select count(*) from message"), [[5000]]);
  assert.deepEqual(rowsIn(copy, "select is_copy from team"), [[1]]);
  assert.deepEqual(rowsIn(path, "select is_copy from team"), [[0]]);
  assert.ok(Number(rowsIn(copy, "select count(*) from project").flat()[0]) > before);
  assert.deepEqual(readdirSync(copies), [nameOf("2026-12-24")]);
});

test("a day has one copy, also with two runs at the same moment", async (context) => {
  const { store, copies } = await place(context);
  const both = await Promise.all([store.copyDaily("2026-12-24"), store.copyDaily("2026-12-24")]);
  assert.deepEqual(both.map(({ kind }) => kind), ["made", "alreadyMade"]);
  const first = readFileSync(join(copies, nameOf("2026-12-24")));
  store.createProject({ name: "two", cardPrefix: "TWO" });
  assert.deepEqual(await store.copyDaily("2026-12-24"), { kind: "alreadyMade" });
  assert.deepEqual(readFileSync(join(copies, nameOf("2026-12-24"))), first);
  assert.equal(readdirSync(copies).length, 1);
  for (const day of ["../2026-12-25", "2026-12-25\n", "today"]) await assert.rejects(store.copyDaily(day), /isn't a day/);
});

test("the last 7 copies stay, and so do files with other names", async (context) => {
  const { store, copies } = await place(context);
  const others = ["before-1.db", "before-2-20261201T000000000Z.db", "team-2026-12-01.db.txt", "my-team-2026-12-01.db", "team-2026-1-1.db"];
  others.forEach((name) => writeFileSync(join(copies, name), "x"));
  mkdirSync(join(copies, "team-2026-11-30.db"));
  symlinkSync(join(copies, "before-1.db"), join(copies, "team-2026-11-29.db"));
  for (const day of days(10, 17)) await store.copyDaily(day);
  assert.deepEqual(readdirSync(copies).toSorted(), [...others, "team-2026-11-29.db", "team-2026-11-30.db", ...days(11, 17).map(nameOf)].toSorted());
});

test("no old copy is deleted when one has more rows, a date after today or can't be read", async (context) => {
  const { store, copies, path } = await place(context);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  for (const day of days(1, 7)) await store.copyDaily(day);
  const all = (last: number) => days(1, last).map(nameOf);
  const kept = async (day: number, problem: object) => {
    assert.deepEqual(await store.copyDaily(days(day, day)[0] ?? ""), { kind: "made", keptOldCopiesBecause: problem });
    assert.deepEqual(readdirSync(copies).filter((name) => name < "team-2026-12-3").toSorted(), all(day));
  };
  writeIn(path, "delete from project where name = 'two'");
  await kept(8, { kind: "fewerRows", file: nameOf("2026-12-07"), table: "project" });
  store.createProject({ name: "two", cardPrefix: "TWO" });
  copyFileSync(join(copies, nameOf("2026-12-07")), join(copies, nameOf("2026-12-31")));
  await kept(9, { kind: "dateAfterToday", file: nameOf("2026-12-31") });
  writeFileSync(join(copies, nameOf("2026-12-31")), "damaged");
  await kept(10, { kind: "unreadable", file: nameOf("2026-12-31") });
});

test("the old copies go also after a permission, a member and a category leave, and nothing else in the folder goes", async (context) => {
  const { store, board, rooms, copies, folder, path } = await place(context);
  mkdirSync(join(folder, "..", "maple"));
  store.createBot({ project: 1, name: "maple", agent: "claude", folder: join(folder, "..", "maple"), description: "", reusesFolder: false }, 1);
  rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
  board.setManager(1, true, 1);
  writeIn(path, "insert into category (project, name, same_as, position) values (1, 'Shop', 'shop', 1); insert into bot_category (bot, project, category) values (1, 1, 1)");
  for (const day of days(1, 12)) await store.copyDaily(day);
  const taken = days(6, 12).map(nameOf);
  assert.deepEqual(readdirSync(copies).toSorted(), taken);
  const others = ["before-59.db", "team-2026-11-01.db"];
  others.forEach((name) => copyFileSync(join(copies, nameOf("2026-12-12")), join(copies, name)));
  writeIn(join(copies, "team-2026-11-01.db"), "update team set id = 'other'");
  for (const day of days(1, 5)) copyFileSync(join(copies, nameOf("2026-12-06")), join(copies, nameOf(day)));
  board.setManager(1, false, 2);
  writeIn(path, "delete from member; delete from bot_category; delete from category");
  assert.deepEqual(await store.copyDaily("2026-12-13"), { kind: "made", keptOldCopiesBecause: null });
  assert.deepEqual(readdirSync(copies).toSorted(), [...others, ...days(7, 13).map(nameOf)].toSorted());
  writeFileSync(join(copies, nameOf("2026-12-07")), "damaged");
  assert.deepEqual(await store.copyDaily("2026-12-14"), { kind: "made", keptOldCopiesBecause: { kind: "unreadable", file: nameOf("2026-12-07") } });
  assert.deepEqual(readdirSync(copies).toSorted(), [...others, ...days(7, 14).map(nameOf)].toSorted());
});

test("a message that is missing still keeps every old copy, also when a permission left", async (context) => {
  const { store, copies, path } = await place(context);
  writeIn(path, messages(3));
  for (const day of days(1, 7)) await store.copyDaily(day);
  writeIn(path, "delete from message where id = 3; delete from permission");
  assert.deepEqual(await store.copyDaily("2026-12-08"), { kind: "made", keptOldCopiesBecause: { kind: "fewerRows", file: nameOf("2026-12-07"), table: "message" } });
  assert.equal(readdirSync(copies).length, 8);
});

test("each table of the team that the server deletes rows from is one that doesn't count", async (context) => {
  const { path } = await place(context);
  const server = sources(new URL("../", migrationsFolder), ".ts");
  const ofTeam = new Set(rowsIn(path, "select name from sqlite_schema where type = 'table'").flat());
  const deleted = [...server.matchAll(/\bdelete\s+from\s+(\S+?)["`]?\s/gi)].map(([, table]) => String(table)).filter((table) => ofTeam.has(table) || table.includes("$"));
  assert.deepEqual(new Set(deleted), tablesThatLoseRows);
  assert.doesNotMatch(sources(migrationsFolder, ".sql"), /on\s+delete\s+cascade/i);
});

test("a copy with one damaged page is noticed, although its rows can be counted", async (context) => {
  const { store, copies } = await place(context);
  for (const day of days(1, 7)) await store.copyDaily(day);
  const damaged = join(copies, nameOf("2026-12-01"));
  const [page] = rowsIn(damaged, "select rootpage from sqlite_schema where name = 'bot_folder'").flat();
  writeFileSync(damaged, readFileSync(damaged).fill(0xff, (Number(page) - 1) * 4096, Number(page) * 4096));
  assert.deepEqual(rowsIn(damaged, "select count(*) from project"), [[1]]);
  assert.deepEqual(await store.copyDaily("2026-12-08"), { kind: "made", keptOldCopiesBecause: { kind: "unreadable", file: nameOf("2026-12-01") } });
  assert.equal(readdirSync(copies).length, 8);
});

test("two days asked at the same moment have a copy each", async (context) => {
  const { store, copies } = await place(context);
  await Promise.all(days(24, 25).map((day) => store.copyDaily(day)));
  assert.deepEqual(readdirSync(copies).toSorted(), days(24, 25).map(nameOf));
});

test("the copies of another team don't count and are never deleted", async (context) => {
  const { store, copies, path } = await place(context);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  for (const day of days(1, 5)) await store.copyDaily(day);
  writeIn(path, "update team set id = 'other'; delete from project where name = 'two'");
  for (const day of days(6, 13)) assert.deepEqual(await store.copyDaily(day), { kind: "made", keptOldCopiesBecause: null });
  assert.deepEqual(readdirSync(copies).toSorted(), [...days(1, 5), ...days(7, 13)].map(nameOf));
});

test("only the tables that both databases have are compared", () => {
  const counts = new Map([["bot", 2], ["message", 5]]);
  assert.equal(tableWithFewerRows(counts, new Map([["bot", 2], ["message", 4], ["old", 9]])), null);
  assert.equal(tableWithFewerRows(counts, new Map([["bot", 2], ["message", 6]])), "message");
});

test("a copy with fewer rows than the database is refused, and deletes nothing", async (context) => {
  const { store, copies, path } = await place(context);
  for (const day of days(1, 7)) await store.copyDaily(day);
  const before = readdirSync(copies);
  const database = new DatabaseSync(path);
  context.after(() => database.close());
  database.exec("begin; insert into project (name, card_prefix) values ('not saved', 'NOT')");
  await assert.rejects(copyDaily(database, copies, "2026-12-08"), { kind: "copy", message: /fewer rows in project/ });
  assert.deepEqual(readdirSync(copies), before);
});

test("a new copy with fewer permissions than the database is refused, also before a migration", async (context) => {
  const { store, copies, folder, path } = await place(context);
  mkdirSync(join(folder, "..", "maple"));
  store.createBot({ project: 1, name: "maple", agent: "claude", folder: join(folder, "..", "maple"), description: "", reusesFolder: false }, 1);
  const database = new DatabaseSync(path);
  context.after(() => database.close());
  database.exec("begin; insert into permission (bot, name, given_ms) values (1, 'manage the board', 1)");
  await assert.rejects(copyDaily(database, copies, "2026-12-08"), { kind: "copy", message: /fewer rows in permission/ });
  await assert.rejects(copyBeforeMigration(database, copies, 59, 1), { kind: "copy", message: /fewer rows in permission/ });
  assert.deepEqual(readdirSync(copies), []);
});

test("a link in the place of the copy is refused, and nothing is written through it", async (context) => {
  const { store, copies, folder } = await place(context);
  writeFileSync(join(folder, "target"), "mine");
  symlinkSync(join(folder, "target"), join(copies, nameOf("2026-12-24")));
  symlinkSync(join(folder, "nothing"), join(copies, nameOf("2026-12-25")));
  for (const day of days(24, 25)) await assert.rejects(store.copyDaily(day), { kind: "copy" });
  assert.equal(readFileSync(join(folder, "target"), "utf8"), "mine");
  assert.ok(!existsSync(join(folder, "nothing")));
});

test("a copy without space on the disk leaves nothing behind and deletes nothing", async (context) => {
  const { store, copies, folder, path, close } = await place(context);
  for (const day of days(1, 7)) await store.copyDaily(day);
  writeIn(path, messages(3000));
  await close();
  const before = readdirSync(copies);
  const program = fileURLToPath(new URL("team-server.ts", import.meta.url));
  const { stdout } = spawnSync("/bin/sh", ["-c", 'ulimit -f 1000; exec "$@"', "sh", process.execPath, program, folder, "2026-12-08"], { encoding: "utf8", timeout: 10000 });
  assert.match(stdout, /^failed: /);
  assert.deepEqual(readdirSync(copies), before);
});

test("a start deletes only the unfinished copies", async (context) => {
  const { copies, folder, close } = await place(context);
  await close();
  const id = "0b0e7a52-6b0f-4c1e-9a53-0f3c5f9f3f11";
  const unfinished = [`copying-${id}.part`, `copying-${id}.part-journal`, `copying-${id}.part-wal`, `copying-${id}.part-shm`];
  const others = [`copying-${id}.part.txt`, `my-copying-${id}.part`, "copying-1.part", "before-1.db", "notes.txt"];
  [...unfinished, ...others].forEach((name) => writeFileSync(join(copies, name), "x"));
  const folderName = `copying-${id.replace("0b", "0c")}.part`;
  const linkName = `copying-${id.replace("0b", "0d")}.part`;
  mkdirSync(join(copies, folderName));
  symlinkSync(join(copies, "notes.txt"), join(copies, linkName));
  writeFileSync(join(folder, unfinished[0] ?? ""), "outside");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  await team.close();
  assert.deepEqual(readdirSync(copies).toSorted(), [...others, folderName, linkName].toSorted());
  assert.ok(existsSync(join(folder, unfinished[0] ?? "")));
});

test("the check of a copy holds nothing in the server, also when the last good one is looked for", async (context) => {
  const { store, copies } = await place(context);
  for (const day of days(1, 7)) await store.copyDaily(day);
  const checked: string[] = [];
  const real = StatementSync.prototype.get;
  context.mock.method(StatementSync.prototype, "get", function get(this: StatementSync, ...given: Parameters<typeof real>) {
    checked.push(this.sourceSQL);
    return real.apply(this, given);
  });
  assert.equal((await store.copyDaily("2026-12-08")).kind, "made");
  assert.equal(await store.lastGoodCopy("2026-12-08"), "2026-12-08");
  assert.ok(checked.length > 0, "the counts of the database itself");
  assert.deepEqual(checked.filter((sql) => sql.includes("quick_check")), []);
  assert.deepEqual(readdirSync(copies).toSorted(), days(2, 8).map(nameOf));
});

test("the end of the team waits for the copy", async (context) => {
  const { store, copies, path, close } = await place(context);
  writeIn(path, messages(3000));
  const copy = store.copyDaily("2026-12-24");
  await close();
  assert.deepEqual(readdirSync(copies), [nameOf("2026-12-24")]);
  assert.equal((await copy).kind, "made");
});

test("a copy that never ends doesn't hold the end of the team", { timeout: 2000 }, async () => {
  await waitAtMost(10, new Promise(() => {}));
  const start = performance.now();
  await waitAtMost(60_000, Promise.resolve());
  assert.ok(performance.now() - start < 1000);
});

test("a copy is made once a day, and one that failed is tried again after 30 minutes", () => {
  const morning = new Date(2026, 11, 24, 8).getTime();
  assert.equal(dayOf(morning), "2026-12-24");
  assert.ok(needsCopy(firstCopyState, morning));
  const made = afterCopy(firstCopyState, { kind: "made", keptOldCopiesBecause: null }, morning).state;
  assert.ok(!needsCopy(made, new Date(2026, 11, 24, 23, 59).getTime()));
  assert.ok(needsCopy(made, new Date(2026, 11, 25).getTime()));
  const failed = afterCopy(made, { kind: "failed", reason: "x" }, new Date(2026, 11, 25).getTime()).state;
  assert.ok(!needsCopy(failed, new Date(2026, 11, 25).getTime() + retryAfterMilliseconds - 1));
  assert.ok(needsCopy(failed, new Date(2026, 11, 25).getTime() + retryAfterMilliseconds));
});

test("each problem is told once, and again only after it was solved", () => {
  const problem = { kind: "unreadable", file: "team-2026-12-01.db" } as const;
  const kept: CopyOutcome = { kind: "made", keptOldCopiesBecause: problem };
  const outcomes: readonly CopyOutcome[] = [{ kind: "failed", reason: "one" }, { kind: "failed", reason: "two" }, kept, kept, { kind: "alreadyMade" }, kept, { kind: "made", keptOldCopiesBecause: null }, kept];
  let state = firstCopyState;
  const notices = outcomes.map((outcome) => {
    const next = afterCopy(state, outcome, 1);
    state = next.state;
    return next.notice?.kind ?? null;
  });
  assert.deepEqual(notices, ["copyFailed", null, "oldCopiesKept", null, null, null, null, "oldCopiesKept"]);
});

test("the server checks every minute, tells a failure once, and stops", async () => {
  let time = new Date(2026, 11, 24, 23, 50).getTime();
  let canceled = 0;
  let changes = 0;
  const shown: unknown[] = [];
  const checks: (() => void)[] = [];
  const asked: string[] = [];
  const told: string[] = [];
  const copy = async (day: string) => {
    asked.push(day);
    if (asked.length < 3) throw new Error(`failure ${asked.length}`);
    return { kind: "made", keptOldCopiesBecause: null } as const;
  };
  const after = (milliseconds: number, run: () => void) => {
    assert.equal(milliseconds, 60_000);
    checks.push(run);
    return () => void (canceled += 1);
  };
  const following = followDailyCopy({ copy, lastGoodCopy: async (today) => `before ${today}`, now: () => time, after, tell: (notice) => void told.push(JSON.stringify(notice)), onChange: () => (changes += 1, void shown.push(following.failed())) });
  assert.equal(following.failed(), null);
  await setImmediate();
  for (let minute = 0; minute < 90; minute += 1) {
    time += 60_000;
    checks.at(-1)?.();
    await setImmediate();
  }
  assert.deepEqual(asked, ["2026-12-24", "2026-12-25", "2026-12-25"]);
  assert.deepEqual(told, ['{"kind":"copyFailed","reason":"failure 1"}']);
  assert.equal(checks.length, 91);
  assert.deepEqual(shown, [{ reason: "failure 1", lastGoodDay: "before 2026-12-24" }, { reason: "failure 2", lastGoodDay: "before 2026-12-25" }, null]);
  assert.equal(changes, 3);
  following.stop();
  assert.equal(canceled, 1);
});

test("a failure that also hides the old copies gives the day of the last one that this server made", async () => {
  let time = new Date(2026, 11, 24).getTime();
  const checks: (() => void)[] = [];
  const following = followDailyCopy({ copy: async (day) => (checks.length === 0 ? { kind: "made", keptOldCopiesBecause: null } : assert.fail(`no permission on ${day}`)), lastGoodCopy: () => assert.fail("no permission"), now: () => time, after: (_milliseconds, run) => (checks.push(run), () => undefined), tell: () => undefined, onChange: () => undefined });
  await setImmediate();
  time = new Date(2026, 11, 25).getTime();
  checks.at(-1)?.();
  await setImmediate();
  assert.deepEqual(following.failed(), { reason: "no permission on 2026-12-25", lastGoodDay: "2026-12-24" });
});

test("the last good copy is the newest of this team that opens, and never one after today", async (context) => {
  const { store, copies, path } = await place(context);
  assert.equal(await store.lastGoodCopy("2026-12-09"), null);
  for (const day of days(1, 4)) await store.copyDaily(day);
  assert.deepEqual(await Promise.all(["2026-12-09", "2026-12-04", "2026-12-03"].map(store.lastGoodCopy)), ["2026-12-04", "2026-12-04", "2026-12-03"]);
  writeFileSync(join(copies, nameOf("2026-12-04")), "damaged");
  writeIn(join(copies, nameOf("2026-12-03")), "update team set id = 'other'");
  assert.equal(await store.lastGoodCopy("2026-12-09"), "2026-12-02");
  writeIn(path, "update team set id = 'new'");
  assert.equal(await store.lastGoodCopy("2026-12-09"), null);
});

test("the server goes on between the readings of two old copies", async (context) => {
  const { store, copies } = await place(context);
  for (const day of days(1, 7)) await store.copyDaily(day);
  let turns = 0;
  const countTurns = () => {
    if (existsSync(join(copies, nameOf("2026-12-08")))) turns += 1;
    counting = nextTurn(countTurns);
  };
  let counting = nextTurn(countTurns);
  await store.copyDaily("2026-12-08");
  clearImmediate(counting);
  assert.ok(turns >= 7, String(turns));
});

test("a server that stops in the middle of a copy doesn't check again", async () => {
  const following = followDailyCopy({ copy: async () => ({ kind: "alreadyMade" }), lastGoodCopy: () => assert.fail("nothing failed"), now: () => 1, after: () => assert.fail("it waits for another check"), tell: () => assert.fail("it tells"), onChange: () => assert.fail("nothing changed") });
  following.stop();
  await setImmediate();
});
