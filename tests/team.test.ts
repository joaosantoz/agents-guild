import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { migrate, readMigrations, type Migration } from "../server/adapters/sqlite/migrations.ts";
import { openDatabase, openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { rowsIn, temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

const known = readMigrations();
const now = Date.UTC(2026, 11, 24, 10, 20, 30, 456);
const next = known.length + 1;
const second: Migration = { number: next, sql: "create table second (id integer primary key) strict" };

async function open(context: TestContext, folder: string, migrations: readonly Migration[] = known): Promise<OpenTeam> {
  const team = await openTeam({ rules: deliveryRules, folder, now: () => now, migrations });
  context.after(() => team.close().catch(() => undefined));
  return team;
}

const teamFolder = (context: TestContext) => join(temporaryFolder(context), "team");
const refuses = (folder: string, kind: string, migrations = known) => assert.rejects(openTeam({ rules: deliveryRules, folder, now: () => now, migrations }), { name: "TeamDatabaseError", kind });
const filesOf = (folder: string) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.endsWith("-shm")).map(({ parentPath, name }) => [join(parentPath, name), readFileSync(join(parentPath, name), "latin1")] as const).filter(([name, content]) => content || !name.endsWith("-wal")));

async function startServer(context: TestContext, folder: string): Promise<{ readonly answer: string; readonly kill: () => Promise<void> }> {
  const child = spawn(process.execPath, [fileURLToPath(new URL("team-server.ts", import.meta.url)), folder], { stdio: ["pipe", "pipe", "ignore"] });
  const ended = once(child, "exit");
  context.after(() => child.kill("SIGKILL"));
  const [answer] = await once(createInterface(child.stdout), "line");
  return {
    answer: String(answer),
    kill: async () => {
      child.kill("SIGKILL");
      await ended;
    },
  };
}

test("of four servers one is the owner, and after its death another one can be", async (context) => {
  const folder = teamFolder(context);
  const servers = await Promise.all(Array.from({ length: 4 }, () => startServer(context, folder)));
  assert.deepEqual(servers.map(({ answer }) => answer).toSorted(), ["notOwner", "notOwner", "notOwner", "owner"]);
  await servers.find(({ answer }) => answer === "owner")?.kill();
  assert.equal((await startServer(context, folder)).answer, "owner");
});

test("a server that is giving up doesn't stop the next one from being the only owner", async (context) => {
  const folder = teamFolder(context);
  await (await openTeam({ rules: deliveryRules, folder, now: Date.now })).close();
  const givingUp = new DatabaseSync(join(folder, "owner.db"));
  context.after(() => givingUp.close());
  givingUp.exec("begin; select * from sqlite_master");
  assert.equal((await startServer(context, folder)).answer, "owner");
  assert.equal((await startServer(context, folder)).answer, "notOwner");
});

test("a second server doesn't open the database", async (context) => {
  const folder = teamFolder(context);
  const first = await startServer(context, folder);
  assert.equal(first.answer, "owner");
  renameSync(join(folder, "team.db"), join(folder, "away.db"));
  await refuses(folder, "notOwner");
  await refuses(folder, "notOwner");
  assert.ok(!existsSync(join(folder, "team.db")));
});

test("only the user can open the folder and the files", async (context) => {
  const folder = teamFolder(context);
  await open(context, folder);
  [folder, join(folder, "copies")].forEach((path) => assert.equal(statSync(path).mode & 0o777, 0o700, path));
  readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile()).forEach(({ name }) => assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600, name));
});

test("what is written is on the disk before the answer", (context) => {
  const database = openDatabase(join(temporaryFolder(context), "team.db"));
  const settings = ["journal_mode", "synchronous", "fullfsync", "checkpoint_fullfsync", "foreign_keys"];
  assert.deepEqual(settings.map((name) => Object.values(database.prepare(`pragma ${name}`).get() ?? {})[0]), ["wal", 2, 1, 1, 1]);
  database.close();
});

test("a folder that others can open is refused, and its permission stays", async (context) => {
  const folder = teamFolder(context);
  for (const mode of [0o750, 0o701]) {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder);
    chmodSync(folder, mode);
    await assert.rejects(openTeam({ rules: deliveryRules, folder, now: () => now }), { kind: "folder", message: /chmod 700 '/ });
    assert.equal(statSync(folder).mode & 0o777, mode);
    assert.deepEqual(readdirSync(folder), []);
  }
});

test("a link or a file in the place of the folder or of the database is refused", async (context) => {
  const place = temporaryFolder(context);
  mkdirSync(join(place, "real"), { mode: 0o700 });
  symlinkSync(join(place, "real"), join(place, "link"));
  writeFileSync(join(place, "file"), "x", { mode: 0o600 });
  for (const name of ["link", "link/", "file"]) await assert.rejects(openTeam({ rules: deliveryRules, folder: join(place, name), now: () => now }), { kind: "folder", message: /is a link or a file/ });
  symlinkSync(join(place, "file"), join(place, "real", "team.db"));
  await refuses(join(place, "real"), "folder");
  assert.equal(readFileSync(join(place, "file"), "utf8"), "x");
});

test("a migration that fails leaves tables, data and version as they were", async (context) => {
  const folder = teamFolder(context);
  const team = await open(context, folder);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  await team.close();
  const path = join(folder, "team.db");
  const state = () => [rowsIn(path, "select name, sql from sqlite_schema order by name"), rowsIn(path, "select * from project"), rowsIn(path, "pragma user_version")];
  const before = state();
  for (const sql of ["create table half (id integer); update project set name = 'changed'; insert into nothing values (1)", "insert into delivery (message, project, bot) values (99, 1, 1)"]) {
    await assert.rejects(openTeam({ rules: deliveryRules, folder, now: () => now, migrations: [...known, { number: next, sql }] }), { kind: "migration", message: new RegExp(`^Migration ${next} failed`) });
    assert.deepEqual(state(), before);
  }
});

test("a database newer than the app is refused and doesn't change", async (context) => {
  const folder = teamFolder(context);
  await (await open(context, folder, [...known, second])).close();
  const before = filesOf(folder);
  await refuses(folder, "newer");
  assert.deepEqual(filesOf(folder), before);
});

test("a migration rebuilds a table that others point to, and the keys are on after it, also when it fails", (context) => {
  withDatabase(join(temporaryFolder(context), "team.db"), (database) => {
    known.forEach((migration) => migrate(database, migration));
    database.exec("insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ana', 'droid', '/a', 1); insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1); insert into delivery (message, project, bot) values (1, 1, 1)");
    const definition = String(database.prepare("select sql from sqlite_schema where name = 'message'").get()?.["sql"]).replace('"message"', "message_new");
    const rebuild = `${definition}; insert into message_new select * from message; drop table message; alter table message_new rename to message;`;
    const keysAreOn = () => assert.equal(database.prepare("pragma foreign_keys").get()?.["foreign_keys"], 1);
    assert.throws(() => migrate(database, { number: next, sql: `${rebuild} delete from message` }), /points to nothing/);
    keysAreOn();
    migrate(database, { number: next, sql: rebuild });
    keysAreOn();
    assert.equal(database.prepare("select count(*) as rows from delivery join message on message.id = delivery.message").get()?.["rows"], 1);
    assert.throws(() => database.exec("insert into delivery (message, project, bot) values (99, 1, 1)"), /FOREIGN KEY/);
  });
});

test("a copy is made before a migration, and an older one with the same name stays", async (context) => {
  const folder = teamFolder(context);
  await (await open(context, folder)).close();
  const copies = join(folder, "copies");
  assert.deepEqual(readdirSync(copies), []);
  copyFileSync(join(folder, "team.db"), join(folder, "older.db"));
  await (await open(context, folder, [...known, second])).close();
  assert.deepEqual(readdirSync(copies), [`before-${next}.db`]);
  const first = readFileSync(join(copies, `before-${next}.db`));
  renameSync(join(folder, "older.db"), join(folder, "team.db"));
  writeIn(join(folder, "team.db"), "insert into project (name, card_prefix) values ('one', 'ONE')");
  await (await open(context, folder, [...known, second])).close();
  assert.deepEqual(readdirSync(copies), [`before-${next}-20261224T102030456Z.db`, `before-${next}.db`]);
  assert.deepEqual(readFileSync(join(copies, `before-${next}.db`)), first);
  assert.deepEqual(rowsIn(join(copies, `before-${next}.db`), "pragma user_version"), [[known.length]]);
});

test("starts that fail in the same migration keep one copy", async (context) => {
  const folder = teamFolder(context);
  await (await open(context, folder)).close();
  const failing = [...known, { number: next, sql: "insert into nothing values (1)" }];
  for (const migrations of [failing, failing, failing]) await refuses(folder, "migration", migrations);
  assert.deepEqual(readdirSync(join(folder, "copies")), [`before-${next}.db`]);
});

test("what can't be read is never replaced by an empty database", async (context) => {
  const folder = teamFolder(context);
  await (await open(context, folder)).close();
  const path = join(folder, "team.db");
  const good = readFileSync(path);
  const damaged = Buffer.from(good);
  damaged.fill(0xff, 4096, 4096 * 6);
  for (const content of [Buffer.from("this is not a database, only a text"), damaged, good.subarray(0, 5000)]) {
    writeFileSync(path, content);
    await refuses(folder, "unreadable");
    assert.deepEqual(readFileSync(path), content);
  }
  rmSync(path);
  writeIn(path, "create table other (id integer)");
  await refuses(folder, "unreadable");
  assert.deepEqual(rowsIn(path, "select name from sqlite_schema"), [["other"]]);
  writeIn(path, "pragma user_version = 1");
  const other = readFileSync(path);
  await refuses(folder, "unreadable");
  assert.deepEqual(readFileSync(path), other);
});

test("a team that had data and lost its file is refused", async (context) => {
  const folder = teamFolder(context);
  const team = await open(context, folder);
  await team.store.copyDaily("2026-12-24");
  await team.close();
  const path = join(folder, "team.db");
  rmSync(path);
  await refuses(folder, "missing");
  assert.ok(!existsSync(path));
  writeFileSync(path, "");
  await refuses(folder, "missing");
  assert.equal(statSync(path).size, 0);
  rmSync(path);
  rmSync(join(folder, "copies", "team-2026-12-24.db"));
  writeFileSync(join(folder, "team.db-wal"), "changes");
  await refuses(folder, "missing");
});

test("a start that stopped before the first migration or before the team had an id goes on", async (context) => {
  const folder = teamFolder(context);
  mkdirSync(folder, { mode: 0o700 });
  const path = join(folder, "team.db");
  writeFileSync(path, "");
  await (await open(context, folder)).close();
  writeIn(path, "delete from team");
  await (await open(context, folder, [...known, second])).close();
  assert.match(String(rowsIn(path, "select id from team")), /^[0-9a-f-]{36}$/);
});

const openStates = `
  insert into project (name, card_prefix) values ('one', 'ONE');
  insert into bot (project, name, agent, folder, created_ms) values (1, 'a', 'droid', '/a', 1), (1, 'b', 'droid', '/b', 1), (1, 'c', 'droid', '/c', 1);
  insert into session (bot, opened_ms) values (1, 1), (2, 1), (3, 1);
  insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1), (1, 'user', 'y', 1);
  insert into delivery (message, project, bot) values (1, 1, 1), (1, 1, 2), (1, 1, 3), (2, 1, 1), (2, 1, 2);
  insert into mark (text, delivery, kind, sending_ms) values ('m1', 1, 'message', 1), ('m2', 2, 'message', 1), ('m3', 3, 'message', 1);
  update delivery set session = bot, mark = 'm' || id, sending_ms = 1, state = case id when 1 then 'sending' when 2 then 'arrived' when 3 then 'unconfirmed' end where id <= 3;`;

test("a copy that is put back gets a new id and sends nothing that was waiting, once", async (context) => {
  const folder = teamFolder(context);
  const path = join(folder, "team.db");
  const team = await open(context, folder);
  writeIn(path, openStates);
  await team.store.copyDaily("2026-12-24");
  await team.close();
  const [id] = rowsIn(path, "select id from team");
  const deliveries = "select state, reason, ended_ms from delivery order by id";
  const untouched = rowsIn(path, deliveries);
  await (await open(context, folder)).close();
  assert.deepEqual(rowsIn(path, deliveries), untouched);
  copyFileSync(join(folder, "copies", "team-2026-12-24.db"), path);
  await (await open(context, folder)).close();
  const restored = () => [rowsIn(path, "select id, is_copy from team"), rowsIn(path, deliveries), rowsIn(path, "select ended_ms from session")];
  const after = restored();
  assert.notDeepEqual(rowsIn(path, "select id from team"), [id]);
  assert.deepEqual(after.slice(1), [
    [
      ["unconfirmed", "restored from a copy", null],
      ["arrived", null, null],
      ["unconfirmed", null, null],
      ["cancelled", "restored from a copy, may have been sent", now],
      ["cancelled", "restored from a copy, may have been sent", now],
    ],
    [[now], [now], [now]],
  ]);
  await (await open(context, folder)).close();
  assert.deepEqual(restored(), after);
});

test("a copy beside the changes of another file is refused", async (context) => {
  const folder = teamFolder(context);
  const path = join(folder, "team.db");
  const team = await open(context, folder);
  await team.store.copyDaily("2026-12-24");
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  const changes = readFileSync(`${path}-wal`);
  await team.close();
  copyFileSync(join(folder, "copies", "team-2026-12-24.db"), path);
  writeFileSync(`${path}-wal`, changes);
  const before = filesOf(folder);
  await assert.rejects(openTeam({ rules: deliveryRules, folder, now: () => now }), { kind: "unreadable", message: /Move away/ });
  assert.deepEqual(filesOf(folder), before);
});

test("a team of version 6 gets the requests of the messages, and its copy still opens in the app of before and in this one", async (context) => {
  const folder = teamFolder(context);
  const before = known.slice(0, 6);
  const old = await open(context, folder, before);
  const path = join(folder, "team.db");
  writeIn(path, "insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ana', 'droid', '/a', 1); insert into room (project, name, created_ms) values (1, 'plans', 1); insert into message (project, author, author_bot, text, created_ms, room) values (1, 'user', null, 'x', 1, 1), (1, 'bot', 1, 'y', 2, 1), (1, 'user', null, 'direct', 3, null)");
  const columns = "id, project, author, author_bot, text, created_ms, room, depth";
  const messages = rowsIn(path, `select ${columns} from message`);
  await old.close();
  await (await open(context, folder)).close();
  assert.deepEqual(rowsIn(path, `select ${columns}, request from message`), messages.map((row) => [...(row as readonly unknown[]), null]));
  for (const migrations of [before, known]) {
    const restored = join(teamFolder(context), "team");
    mkdirSync(restored, { mode: 0o700, recursive: true });
    copyFileSync(join(folder, "copies", "before-7.db"), join(restored, "team.db"));
    if (migrations === before) writeIn(join(restored, "team.db"), "update team set is_copy = 0");
    await (await open(context, restored, migrations)).close();
    assert.deepEqual(rowsIn(join(restored, "team.db"), `select ${columns} from message`), messages);
    assert.deepEqual(rowsIn(join(restored, "team.db"), "pragma user_version"), [[migrations.length]]);
  }
});

for (const [what, sql, isPaused] of [
  ["a direct message waits", "insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1); insert into delivery (message, project, bot) values (1, 1, 1)", true],
  ["nothing waits", "insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1); insert into delivery (message, project, bot, state, ended_ms) values (1, 1, 1, 'cancelled', 1)", false],
  ["only a call of a room waits", "insert into room (project, name, created_ms) values (1, 'plans', 1); insert into message (project, author, text, created_ms, room) values (1, 'user', 'x', 1, 1); insert into delivery (message, project, bot, room) values (1, 1, 1, 1)", false],
] as const) {
  test(`the first start with the queue on holds the open terminals, and ${isPaused ? "pauses" : "doesn't pause"} the team when ${what}`, async (context) => {
    const folder = teamFolder(context);
    const path = join(folder, "team.db");
    const old = await open(context, folder, known.slice(0, 7));
    writeIn(path, `insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ana', 'claude', '/a', 1), (1, 'bia', 'claude', '/b', 1);
      insert into session (bot, opened_ms, ended_ms, held) values (1, 1, 2, null), (1, 3, null, null), (2, 3, null, 'stopped'); ${sql}`);
    await old.close();
    for (const time of ["first", "second"]) {
      await (await open(context, folder)).close();
      assert.deepEqual(rowsIn(path, "select held from session order by id").flat(), time === "first" ? [null, "typed text", "stopped"] : [null, null, null]);
      const [pausedAt, because] = rowsIn(path, "select paused_ms, paused_because from team").flat();
      assert.deepEqual([typeof pausedAt === "number", because], time === "first" && isPaused ? [true, "firstStart"] : [false, null]);
      writeIn(path, "update session set held = null; update team set paused_ms = null, paused_because = null");
    }
  });
}
