import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { spawn } from "node-pty";
import { countsOf } from "../server/adapters/sqlite/rows.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { stateOfCheck } from "../server/core/team/card-checks.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { receivedIn } from "../server/core/team/received.ts";
import { at, card, madeUpTeam } from "./made-up-team.ts";
import { root, run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, temporaryFolder, withDatabase } from "./team-folders.ts";

const question = "Type import to save it";
const program = `${root}server/import.ts`;

function placeOf(context: TestContext, { value = madeUpTeam(), name = "team" }: { readonly value?: unknown; readonly name?: string } = {}) {
  const folder = temporaryFolder(context);
  const [file, configuration, team] = [`${folder}/file.json`, `${folder}/config.json`, `${folder}/${name}`];
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  writeFileSync(configuration, JSON.stringify({ agents: { claude: ["claude"] }, team: { folder: team, user: "zoe" } }));
  return { folder, file, configuration, team, database: `${team}/team.db` };
}
type Place = ReturnType<typeof placeOf>;

function withFolders({ folder }: Place, value = madeUpTeam()): object {
  value.bots.forEach((bot) => Object.assign(bot, { folder: `${folder}${bot.folder}` }));
  return value;
}

const withoutTerminal = ({ file, configuration }: Place) => spawnSync(process.execPath, [program, file, configuration], { encoding: "utf8", input: "import\n", timeout: 15_000 });

// The question exists only in a terminal.
async function asked(context: TestContext, { file, configuration }: Place) {
  const terminal = spawn(process.execPath, [program, file, configuration], { cols: 200, rows: 50 });
  let output = "";
  let code: number | null = null;
  terminal.onData((text) => void (output += text));
  terminal.onExit(({ exitCode, signal }) => void (code = signal ? 128 + signal : exitCode));
  context.after(() => void (code === null && process.kill(terminal.pid, "SIGKILL")));
  const ended = async () => {
    await until(() => code !== null, () => `, and the import wrote: ${output}`);
    return { code, output };
  };
  await until(() => output.includes(question) || code !== null);
  assert.ok(output.includes(question), output);
  return { pid: terminal.pid, output: () => output, answer: (text: string) => (terminal.write(text), ended()), ended };
}

const dataOf = ({ database }: Place) => {
  const counts = withDatabase(database, countsOf);
  return ["project", "bot", "card", "room", "message", "note", "session", "delivery", "card_change"].map((table) => counts.get(table));
};
const nothing = Array.from({ length: 9 }, () => 0);

test("a team enters after the answer, and the database has what the file says", async (context) => {
  const place = placeOf(context);
  const importing = await asked(context, place);
  assert.match(importing.output(), /bots enter off and without permissions/);
  const { code, output } = await importing.answer("import\r");
  assert.equal(code, 0, output);
  assert.match(output, /The team was saved/);
  const rows = (sql: string) => rowsIn(place.database, sql);
  assert.deepEqual(rows("select name, is_on, removed_ms is null, model, effort, class, color from bot order by id"), [["maple", 0, 1, "large", "high", "mage", "teal"], ["biscuit", 0, 1, null, null, null, null], ["pebble", 0, 0, null, null, null, null], ["spoon", 0, 1, null, null, null, null]]);
  assert.deepEqual(rows("select card_prefix, last_card from project order by id"), [["GARDEN", 9], ["KITCHEN", 0]]);
  assert.deepEqual(rows("select category.name as category_name, bot.name from bot_category join category on category.id = category join bot on bot.id = bot"), [["Builders", "maple"]]);
  assert.deepEqual(rows("select number, place, position, created_by, idea_of, bot, approval is not null from card order by id"), [[1, "done", 1, 3, 2, 1, 1], [2, "todo", 1, null, null, null, 0], [3, "todo", 2, null, null, null, 0]]);
  assert.deepEqual(rows("select author, author_bot, field, previous, value, reason, created_ms from card_change where card = 1 order by id"), [
    ["user", null, "created", null, null, null, Date.parse(at(1))],
    ["bot", 1, "comment", null, "I start now.", null, Date.parse(at(2))],
    ["user", null, "approval", null, "yes", "It is small.", Date.parse(at(3))],
    ["app", null, "place", "todo", "done", null, Date.parse(at(4))],
    ["user", null, "bot", null, "1", null, Date.parse(at(4))],
    ["user", null, "priority", null, "high", null, Date.parse(at(5))],
    ["user", null, "details", "", "Two lines", null, Date.parse(at(5))],
    ["user", null, "order", null, null, null, Date.parse(at(6))],
  ]);
  assert.deepEqual(rows("select author, field, value, reason from card_change where card = 2 order by id"), [["app", "created", null, "imported"], ["app", "place", "todo", "imported"]]);
  assert.deepEqual(rows("select state, ended_by, reason, after_change from card_run order by id"), [["done", "bot", null, 2], ["cancelled", "app", "imported while it was open", 8]]);
  assert.deepEqual(rows("select one.number, other.number as waited from card_wait join card as one on one.id = card join card as other on other.id = waits_for order by card_wait.id"), [[2, 1], [2, 3]]);
  assert.deepEqual(rows("select epic.name from card_epic join epic on epic.id = epic"), [["Roses"]]);
  assert.deepEqual(rows("select author, author_bot, room, quoted, text from message order by id"), [["user", null, null, null, "Hello"], ["bot", 2, 1, null, "Hello"], ["app", null, 1, 2, "Hello"], ["bot", 2, null, 1, "Hello"]]);
  assert.deepEqual(rows("select state, reason, session from delivery order by id"), [["finished", null, 1], ["cancelled", "not delivered before the import", null]]);
  assert.deepEqual(rows("select bot, conversation, was_ready, opened_ms, ended_ms is not null from session"), [[1, null, 0, Date.parse(at(0)), 1]]);
  assert.deepEqual(rows("select bot, seen from member order by position"), [[1, 4], [2, 4]]);
  assert.deepEqual(rows("select text, author, author_bot, is_decision, removed_by from note order by id"), [["Water in the morning", "user", null, 1, null], ["Old note", "bot", 1, 0, "user"]]);
  const team = await openTeam({ folder: place.team, now: Date.now, rules: deliveryRules });
  const check = team.board.check({ project: 1, number: 1 });
  const authorsFor = (bot: number) => receivedIn('<hc from="t1 maple" message="1">Hello</hc>', (marks) => team.queue.sentWith(bot, marks)).map(({ sent }) => sent?.author);
  assert.deepEqual([authorsFor(1), authorsFor(2)], [[{ kind: "user" }], [undefined]]);
  await team.close();
  assert.ok(check);
  assert.deepEqual([check.command, check.folder, stateOfCheck(check, check.folderIdentity)], ["npm test", "/bots/maple", "notConfirmed"]);
  assert.deepEqual(rows("select * from permission"), []);
  assert.deepEqual(rows("pragma foreign_key_check"), []);
});

test("the same file gives the same team twice", async (context) => {
  const dumps = [];
  for (const name of ["first", "second"]) {
    const place = placeOf(context, { name });
    await (await asked(context, place)).answer("import\r");
    dumps.push(withDatabase(place.database, (database) => [...countsOf(database).keys()].filter((table) => table !== "team").map((table) => [table, database.prepare(`select * from "${table}"`).all().map((row) => Object.values(row))])));
  }
  assert.ok(dumps[0]?.some(([, rows]) => rows?.length === 4));
  assert.deepEqual(dumps[0], dumps[1]);
});

test("another answer, Ctrl+C, no terminal or a kill leaves the team without data", async (context) => {
  const place = placeOf(context);
  const other = await (await asked(context, place)).answer("yes\r");
  assert.deepEqual([other.code, dataOf(place)], [0, nothing]);
  assert.match(other.output, /Nothing of the file was saved/);
  const interrupted = await (await asked(context, place)).answer("\u0003");
  assert.deepEqual([interrupted.output.includes("Nothing of the file was saved"), dataOf(place)], [true, nothing]);
  const piped = withoutTerminal(place);
  assert.match(piped.stdout, /What enters[\s\S]*Nothing of the file was saved/);
  assert.deepEqual(dataOf(place), nothing);
  const killed = await asked(context, place);
  process.kill(killed.pid, "SIGKILL");
  assert.equal((await killed.ended()).code, 137);
  assert.deepEqual(dataOf(place), nothing);
  const saved = await (await asked(context, place)).answer("import\r");
  assert.match(saved.output, /The team was saved/);
});

test("a file with a problem, or that doesn't fit this computer, changes nothing on the disk", (context) => {
  const whole = JSON.stringify(madeUpTeam());
  const refusals: readonly (readonly [unknown, RegExp])[] = [
    [whole.slice(0, -40), /isn't a whole JSON/],
    [{ ...madeUpTeam(), version: 2 }, /reads only the version 1/],
    [{ ...madeUpTeam(), cards: [card(1), card(1)], messages: [] }, /cards\[1\]\.number is the number of another card/],
    [{ ...madeUpTeam(), cards: [card(1, { bot: "nobody" })] }, /cards\[0\]\.bot is a bot that isn't in the file/],
  ];
  refusals.forEach(([value, message]) => {
    const place = placeOf(context, { value });
    const { status, stderr } = withoutTerminal(place);
    assert.equal(status, 1);
    assert.match(stderr, message);
    assert.equal(existsSync(place.team), false);
  });
  const place = placeOf(context);
  mkdirSync(`${place.folder}/bots/biscuit`, { recursive: true });
  symlinkSync(`${place.folder}/bots/biscuit`, `${place.folder}/bots/maple`);
  writeFileSync(place.file, JSON.stringify(withFolders(place)));
  assert.match(withoutTerminal(place).stderr, /bots\[1\]\.folder is on this computer the folder of another bot/);
  assert.equal(existsSync(place.team), false);
  assert.deepEqual(readdirSync(`${place.folder}/bots/biscuit`), []);
});

test("a team with data, or that another server runs, is refused", async (context) => {
  const place = placeOf(context);
  const team = await openTeam({ folder: place.team, now: Date.now, rules: deliveryRules });
  assert.match(withoutTerminal(place).stderr, /Another server already runs this team/);
  team.store.createProject({ name: "Attic", cardPrefix: "ATTIC" });
  await team.close();
  const { status, stderr } = withoutTerminal(place);
  assert.equal(status, 1);
  assert.match(stderr, /already has data/);
  assert.deepEqual(rowsIn(place.database, "select name from project"), [["Attic"]]);
});

test("a hostile text runs nothing and is saved as it is", async (context) => {
  const place = placeOf(context);
  const hostile = `'); drop table card; -- $(touch ${place.folder}/ran) \`touch ${place.folder}/ran\``;
  const value = { ...madeUpTeam(), cards: [card(1, { title: hostile.slice(0, 200).trim(), details: hostile, check: { command: `touch ${place.folder}/ran`, folder: place.folder, allowsWorktree: false } })], notes: [], leftOut: [{ kind: hostile.slice(0, 60).trim(), count: 1, why: "None" }] };
  writeFileSync(place.file, JSON.stringify(value));
  await (await asked(context, place)).answer("import\r");
  assert.deepEqual(rowsIn(place.database, "select title, details from card"), [[hostile.slice(0, 200).trim(), hostile]]);
  assert.equal(existsSync(`${place.folder}/ran`), false);
});

test("after the import and two starts of the server, no bot opened, no message left and no card began", async (context) => {
  const place = placeOf(context);
  ["maple", "biscuit", "spoon"].forEach((name) => mkdirSync(`${place.folder}/bots/${name}`, { recursive: true }));
  writeFileSync(place.file, JSON.stringify(withFolders(place)));
  await (await asked(context, place)).answer("import\r");
  const read = () => rowsIn(place.database, "select 'session', count(*) from session union all select 'message', count(*) from message union all select state, count(*) from delivery group by state union all select 'run ' || state, count(*) from card_run group by state union all select 'on', count(*) from bot where is_on = 1 union all select 'check', count(*) from check_run");
  const before = read();
  for (const time of [1, 2]) {
    const session = fakeSession(context);
    const { states, stop } = await run(context, session, { agents: { claude: [`${session.folder}/claude`] }, team: { folder: place.team } });
    await until(() => states.at(-1)?.terminals === "connected" && states.at(-1)?.team !== null);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.deepEqual(states.at(-1)?.inbox?.lines, []);
    assert.equal(await stop("SIGTERM"), 0);
    assert.deepEqual(read(), before, `start ${time}`);
  }
});

test("an imported bot isn't turned on without a choice, and opens the old conversation that the user chose", async (context) => {
  const place = placeOf(context);
  const session = fakeSession(context);
  const home = `${place.folder}/home`;
  const folder = `${place.folder}/bots/maple`;
  const conversation = randomUUID();
  const projects = `${home}/.claude/projects/${folder.replaceAll(/[^a-zA-Z0-9]/g, "-")}`;
  [projects, ...["maple", "biscuit", "spoon"].map((name) => `${place.folder}/bots/${name}`)].forEach((path) => mkdirSync(path, { recursive: true }));
  writeFileSync(`${projects}/${conversation}.jsonl`, `${JSON.stringify({ type: "user", uuid: randomUUID(), cwd: folder, timestamp: at(1), message: { role: "user", content: "Water the roses" } })}\n`);
  writeFileSync(place.file, JSON.stringify(withFolders(place)));
  await (await asked(context, place)).answer("import\r");

  const inHome = { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: home } } };
  const { origin, token, states } = await run(context, inHome, { agents: { claude: [`${session.folder}/claude`] }, team: { folder: place.team } });
  await until(() => states.at(-1)?.terminals === "connected");
  const start = async (body: object) => {
    const response = await fetch(`${origin}/api/team/bots/1/start`, { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, code: text === "" ? null : JSON.parse(text).error?.code };
  };
  assert.deepEqual(await start({}), { status: 409, code: "conversation_not_chosen" });
  assert.deepEqual(rowsIn(place.database, "select conversation from session where bot = 1"), [[null]]);
  const chosen = await start({ conversation, isConfirmed: true });
  assert.ok(chosen.status < 300, JSON.stringify(chosen));
  assert.deepEqual(rowsIn(place.database, "select conversation, is_chosen from session where bot = 1 order by id"), [[null, 0], [conversation, 1]]);
  const events = () => (existsSync(`${session.folder}/events`) ? readFileSync(`${session.folder}/events`, "utf8") : "");
  await until(() => events().includes('"created"'));
  assert.equal(events().split('"created"').length, 2);
  assert.ok(events().includes(`"--resume","${conversation}"`), events());
});
