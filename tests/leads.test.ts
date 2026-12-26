import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import type { LeadChosenAsBot } from "../server/core/ports/leads.ts";
import { createTeamChangeCommand } from "../server/core/team/team-command.ts";
import { knownLooks } from "../server/http/team.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const fail = () => assert.fail();

type World = Awaited<ReturnType<typeof organizing>>;

async function organizing(context: TestContext) {
  const world = await place(context, { starters: [] });
  writeIn(world.path, "update bot set is_on = 1");
  world.team().board.setOrganizer(maple, true, 1);
  const { store } = world.team();
  const lead = (name: string, leading: string | null, version = 1, session = maple) => store.chooseLeadAsBot({ session, name, version, lead: leading }, 5);
  const now = (bot = biscuit) => {
    const { version, bot: leading, removed } = store.bots(1).find(({ id }) => id === bot)?.lead ?? assert.fail("no bot");
    return [version, leading, removed];
  };
  const rows = () => rowsIn(world.path, "select id, closed_by from team_change order by id");
  return { ...world, store, lead, now, rows };
}

test("a bot with the permission chooses who leads another and takes the lead away, and the change says who, when and the lead of before", async (context) => {
  const { store, lead, now } = await organizing(context);
  assert.deepEqual(now(), [1, null, null]);
  assert.deepEqual(lead("biscuit", "cedar"), { kind: "chosen", version: 2 });
  assert.deepEqual(store.leadChanges(), [{ id: 1, bot: biscuit, author: { bot: maple, name: "maple" }, before: null, atMilliseconds: 5 }]);
  assert.deepEqual(lead("biscuit", null, 2), { kind: "chosen", version: 3 });
  assert.deepEqual([now(), store.leadChanges().map(({ id, before }) => [id, before])], [[3, null, null], [[2, cedar]]]);
  assert.deepEqual([store.categoryChanges(), store.descriptionChanges(), store.lookChanges()], [[], [], []]);
});

test("each refusal of a lead changes nothing", async (context) => {
  const cases: readonly [LeadChosenAsBot["kind"], (world: World) => unknown][] = [
    ["mayNotOrganize", ({ lead }) => lead("biscuit", "maple", 1, cedar)],
    ["callerNotFound", ({ lead, path }) => (writeIn(path, "update session set ended_ms = 1 where id = 1"), lead("biscuit", "maple"))],
    ["notFound", ({ lead }) => lead("walnut", "maple")],
    ["beingRemoved", ({ lead, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 2"), lead("biscuit", "maple"))],
    ["changed", ({ lead }) => lead("biscuit", "maple", 2)],
    ["changed", ({ lead }) => lead("biscuit", null, 2)],
    ["same", ({ lead }) => lead("biscuit", null)],
    ["itself", ({ lead }) => lead("biscuit", "biscuit")],
    ["leadNotFound", ({ lead }) => lead("biscuit", "walnut")],
    ["leadNotFound", ({ lead, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 3"), lead("biscuit", "cedar"))],
    ["leadNotFound", ({ lead, store }) => (store.removeBot(cedar, 2), lead("biscuit", "cedar"))],
    ["leadNotFound", ({ lead, store, path }) => (store.createProject({ name: "two", cardPrefix: "TWO" }), writeIn(path, "update bot set project = 2 where id = 3"), lead("biscuit", "cedar"))],
  ];
  for (const [kind, attempt] of cases) {
    const world = await organizing(context);
    assert.deepEqual(attempt(world), { kind }, kind);
    assert.deepEqual([world.rows(), world.now()], [[], [1, null, null]], kind);
  }
});

test("the user is refused in the same cases, also with the number of a bot of another project", async (context) => {
  const { store, path, now } = await organizing(context);
  assert.deepEqual([store.chooseLead(9, 1, maple), store.chooseLead(biscuit, 2, maple), store.chooseLead(biscuit, 1, biscuit), store.chooseLead(biscuit, 1, 9)].map(({ kind }) => kind), ["notFound", "changed", "itself", "leadNotFound"]);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  writeIn(path, "update bot set project = 2 where id = 3");
  assert.deepEqual([store.chooseLead(biscuit, 1, cedar), now()], [{ kind: "leadNotFound" }, [1, null, null]]);
});

test("no change closes a circle, and of two that would close one together the second is refused", async (context) => {
  const { store, lead, now } = await organizing(context);
  assert.equal(lead("biscuit", "maple").kind, "chosen");
  assert.equal(store.chooseLead(maple, 1, biscuit).kind, "circle");
  assert.equal(store.chooseLead(cedar, 1, biscuit).kind, "chosen");
  assert.equal(lead("maple", "cedar").kind, "circle");
  assert.deepEqual([now(maple), now(biscuit), now(cedar)], [[1, null, null], [2, maple, null], [2, biscuit, null]]);
});

test("the database itself refuses a circle, the same bot and a bot of another project", async (context) => {
  const { store, path } = await organizing(context);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  writeIn(path, "update bot set lead = 1 where id = 2");
  assert.throws(() => writeIn(path, "update bot set lead = 2 where id = 1"), /circle/);
  assert.throws(() => writeIn(path, "update bot set lead = 1 where id = 1"), /circle/);
  writeIn(path, "update bot set project = 2 where id = 3");
  assert.throws(() => writeIn(path, "update bot set lead = 3 where id = 1"), /same project/);
});

test("the undo brings the lead of before back, one change at a time and once for two clicks", async (context) => {
  const { store, lead, now } = await organizing(context);
  store.describeAsBot({ session: maple, name: "biscuit", version: 1, description: "reads" }, 5);
  lead("biscuit", "maple");
  lead("biscuit", "cedar", 2);
  const undo = (id: number, version: number) => store.undoChange(id, version, 9);
  assert.deepEqual([undo(2, 3), undo(3, 2), undo(3, 3), undo(3, 4)], ["changed", "changed", "undone", "changed"]);
  assert.deepEqual(now(), [4, maple, null]);
  assert.deepEqual([undo(2, 4), now(), store.leadChanges()], ["undone", [5, null, null], []]);
  assert.equal(store.descriptionChanges().length, 1);
});

test("an undo that would close a circle changes nothing, and works after the other lead changes", async (context) => {
  const { store, lead, now } = await organizing(context);
  store.chooseLead(biscuit, 1, cedar);
  lead("biscuit", null, 2);
  store.chooseLead(cedar, 1, biscuit);
  assert.deepEqual([store.undoChange(1, 3, 9), now(), store.leadChanges().length], ["leadCircle", [3, null, null], 1]);
  store.chooseLead(cedar, 2, null);
  assert.deepEqual([store.undoChange(1, 3, 9), now()], ["undone", [4, cedar, null]]);
});

test("a choice of the user closes the leads of that bot only, and one over an old version closes nothing", async (context) => {
  const { store, lead, rows } = await organizing(context);
  lead("biscuit", "maple");
  lead("cedar", "maple");
  store.describeAsBot({ session: maple, name: "biscuit", version: 1, description: "reads" }, 5);
  assert.equal(store.chooseLead(biscuit, 1, null).kind, "changed");
  assert.equal(store.leadChanges().length, 2);
  assert.equal(store.chooseLead(biscuit, 2, null).kind, "chosen");
  assert.deepEqual([rows(), store.undoChange(1, 3, 9)], [[[1, "user"], [2, null], [3, null]], "changed"]);
});

test("a removed lead leaves its bots without one, says its name until somebody chooses again, and no undo brings it back", async (context) => {
  const { store, lead, now, rows } = await organizing(context);
  store.chooseLead(maple, 1, cedar);
  lead("biscuit", "cedar");
  lead("biscuit", "maple", 2);
  lead("biscuit", "cedar", 3);
  assert.equal(store.removeBot(cedar, 6), "removed");
  assert.deepEqual([now(maple), now(biscuit)], [[3, null, "cedar"], [5, null, "cedar"]]);
  assert.deepEqual([rows(), store.leadChanges(), store.undoChange(3, 5, 9)], [[[1, "removal"], [2, "removal"], [3, "removal"]], [], "changed"]);
  store.chooseLead(biscuit, 5, null);
  assert.deepEqual(now(), [6, null, null]);
});

test("a removal keeps the bots of another lead, and closes a change that would go back to the removed one", async (context) => {
  const { store, lead, now } = await organizing(context);
  store.chooseLead(biscuit, 1, cedar);
  lead("biscuit", "maple", 2);
  store.removeBot(cedar, 6);
  assert.deepEqual([now(), store.leadChanges()], [[3, maple, null], []]);
});

test("the update leaves every bot without a lead", async (context) => {
  const { team, open } = await place(context, { migrations: readMigrations().slice(0, 68), starters: [] });
  await team().close();
  const { store } = await open(readMigrations());
  assert.deepEqual(store.bots(1).map(({ lead }) => lead), Array.from({ length: 3 }, () => ({ version: 1, bot: null, removed: null })));
});

test("the command says each refusal of a lead", () => {
  let answer: object = { kind: "chosen", version: 2 };
  const asked: unknown[] = [];
  const ask = createTeamChangeCommand({ looks: knownLooks, team: "/t/bin/guild", store: { rolesFor: () => null }, live: { describeAsBot: fail, changeCategoriesAsBot: fail, chooseLookAsBot: fail, chooseLeadAsBot: (request) => (asked.push(request), answer as never) } });
  const choose = (lead: string | null) => ask(7, { kind: "chooseLead", bot: "biscuit", version: 1, lead });
  assert.deepEqual([choose("maple"), asked], [{ kind: "leadChosen", bot: "biscuit", version: 2 }, [{ session: 7, name: "biscuit", version: 1, lead: "maple" }]]);
  const reasons = { mayNotOrganize: /Only the user gives it, on the page/, notFound: /no bot biscuit/, beingRemoved: /biscuit is being removed/, changed: /guild team show/, same: /maple already leads biscuit/, leadNotFound: /no bot maple/, itself: /can't lead itself/, circle: /so maple can't lead biscuit/ };
  for (const [kind, text] of Object.entries(reasons)) {
    answer = { kind };
    const refusal = choose("maple");
    assert.match(refusal?.kind === "refused" ? refusal.reason : "", text, kind);
  }
  answer = { kind: "same" };
  const none = choose(null);
  assert.match(none?.kind === "refused" ? none.reason : "", /biscuit already has no lead\. Nothing was changed\.$/);
  answer = { kind: "callerNotFound" };
  assert.equal(choose("maple"), null);
});

test("guild team lead chooses a lead or none, and show says who leads each bot", async (context) => {
  const team = await teamIn(context, undefined, undefined, undefined, undefined, true);
  writeIn(team.path, `${sessions}; update bot set is_on = 1`);
  team.board.setOrganizer(1, true, 1);
  const run = (...words: readonly string[]) => runAs(team, "t1", ["team", "lead", ...words]);
  assert.deepEqual(await run("bay", "ant", "--version", "1"), { code: 0, errors: "", output: "The lead of bay is saved. Its version is 2. The user sees the change, and can undo it.\n" });
  assert.match((await runAs(team, "t2", ["team", "show"])).output, /^bay \(you\) .*  lead version 2, led by ant  is bay$/m);
  assert.match((await run("ant", "bay", "--version", "1")).errors, /ant leads bay/);
  assert.match((await runAs(team, "t2", ["team", "lead", "cod", "ant", "--version", "1"])).errors, /Only the user gives it/);
  assert.equal((await run("bay", "--none", "--version", "2")).code, 0);
  assert.match((await runAs(team, "t2", ["team", "show"])).output, /^bay \(you\) .*  lead version 3, answers to the user  is bay$/m);
  const wrong = [[], ["bay"], ["bay", "ant"], ["bay", "--version", "3"], ["bay", "ant", "--version", "0"], ["bay", "ant", "--version", "3", "cod"], ["bay", "ant", "--class", "3"]];
  for (const words of wrong) assert.equal((await run(...words)).code, 2, words.join(" "));
});

test("a bot that leads another gets a lead of its own", async (context) => {
  const { store, now } = await organizing(context);
  assert.equal(store.chooseLead(cedar, 1, biscuit).kind, "chosen");
  assert.equal(store.chooseLead(biscuit, 1, maple).kind, "chosen");
  assert.deepEqual([now(biscuit), now(cedar)], [[2, maple, null], [2, biscuit, null]]);
});
