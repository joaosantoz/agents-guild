import assert from "node:assert/strict";
import { chmodSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { SetupBot, TeamSetupAnswer } from "../contract/team-setup.ts";
import { createSetupFiles } from "../server/adapters/files/setup-files.ts";
import { countsOf } from "../server/adapters/sqlite/rows.ts";
import { writersOf } from "../server/configuration.ts";
import { largestSetup } from "../server/core/team/setup-file.ts";
import { createTeamSetup } from "../server/core/team/team-setup.ts";
import { teamSetupRoutes } from "../server/http/team-setup.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { withDatabase, writeIn } from "./team-folders.ts";

const plain = { project: "one", category: null, description: "", agent: "claude", model: null, class: null, color: null, lead: null };
const bot = (name: string, changes: object = {}) => ({ ...plain, name, folder: `~/${name}`, ...changes });
const team = [bot("maple"), bot("biscuit"), bot("cedar")];
const project = { name: "one", cardPrefix: "ONE", categories: [] as readonly string[] };
const setupOf = (bots: readonly object[], projects: readonly object[] = [project]) => ({ format: "agents-guild-setup", version: 1, projects, bots });

// The home of the user has the folders of maple (1), biscuit (2) and cedar (3), all of the project one.
async function here(context: TestContext) {
  const world = await place(context, { starters: [] });
  const root = realpathSync(join(world.path, "../.."));
  const file = join(root, "setup.json");
  const read = async (home = root) => {
    const { store, models } = world.team();
    const [{ answer } = assert.fail()] = teamSetupRoutes(createTeamSetup({ setup: { written: "setup.json", path: file }, files: createSetupFiles(), store, models, home, writersOf }), () => assert.fail("nothing is created"));
    const { status, body } = await answer({} as never);
    assert.equal(status, 200);
    return body as TeamSetupAnswer;
  };
  const write = (value: unknown) => writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  const compared = async (bots: readonly object[], projects?: readonly object[]) => {
    write(setupOf(bots, projects));
    const answer = await read();
    return answer.kind === "read" ? answer : assert.fail(JSON.stringify(answer));
  };
  const refused = async (value?: unknown) => {
    if (value !== undefined) write(value);
    const answer = await read();
    return answer.kind === "refused" ? answer.problems : assert.fail(answer.kind);
  };
  return { ...world, root, file, read, write, compared, refused };
}

const stateOf = (one: SetupBot | undefined) => (one?.state === "different" ? one.differences.map(({ field, canUse }) => `${field}${canUse ? "" : " fixed"}`) : one?.state);

test("the same team in the file and here has no difference", async (context) => {
  const { compared, root } = await here(context);
  const { projects, bots } = await compared(team);
  assert.deepEqual(projects, [{ state: "same", name: "one", cardPrefix: { inFile: "ONE", here: "ONE" }, categories: [] }]);
  assert.deepEqual(bots.map(stateOf), ["same", "same", "same"]);
  assert.deepEqual(bots[0], { state: "same", bot: maple, inFile: team[0], here: { ...team[0], folder: join(root, "maple") }, folder: { path: join(root, "maple"), kind: "folder" }, differences: [] });
});

test("a project, a category and a bot that exist on one side only say on which", async (context) => {
  const { compared, team: open, root } = await here(context);
  const { store } = open();
  store.createProject({ name: "two", cardPrefix: "TWO" });
  store.createCategory(1, 1, "Builders");
  store.createCategory(1, 2, "writers");
  const { projects, bots } = await compared([...team.slice(0, 2), bot("walnut", { project: "three" })], [{ ...project, categories: ["builders", "Helpers"] }, { name: "three", cardPrefix: "THREE", categories: ["new"] }]);
  assert.deepEqual(projects, [
    { state: "same", name: "one", cardPrefix: { inFile: "ONE", here: "ONE" }, categories: [{ name: "builders", state: "same" }, { name: "Helpers", state: "onlyInFile" }, { name: "writers", state: "onlyHere" }] },
    { state: "onlyInFile", name: "three", cardPrefix: { inFile: "THREE", here: null }, categories: [{ name: "new", state: "onlyInFile" }] },
    { state: "onlyHere", name: "two", cardPrefix: { inFile: null, here: "TWO" }, categories: [] },
  ]);
  assert.deepEqual(bots.map(stateOf), ["same", "same", "onlyInFile", "onlyHere"]);
  assert.deepEqual(bots[2], { state: "onlyInFile", inFile: bot("walnut", { project: "three" }), folder: { path: join(root, "walnut"), kind: "missing" }, wasRemoved: false });
  assert.deepEqual(bots[3], { state: "onlyHere", bot: cedar, here: bot("cedar", { folder: join(root, "cedar") }) });
});

test("a bot that the user removed is only in the file, by its name or by its folder", async (context) => {
  const { compared, team: open } = await here(context);
  open().store.removeBot(cedar, 5);
  const removed = async (one: object) => {
    const last = (await compared([...team.slice(0, 2), one])).bots[2];
    return last?.state === "onlyInFile" && last.wasRemoved;
  };
  assert.deepEqual([await removed(bot("cedar", { folder: "~/new" })), await removed(bot("walnut", { folder: "~/cedar" })), await removed(bot("walnut"))], [true, true, false]);
});

test("each field that differs is told, with the ones that the app can't change", async (context) => {
  const { compared, team: open, path } = await here(context);
  const { store } = open();
  store.createCategory(1, 1, "Builders");
  store.createProject({ name: "two", cardPrefix: "TWO" });
  const projects = [{ ...project, categories: ["Builders"] }, { name: "two", cardPrefix: "TWO", categories: [] }];
  const cases: readonly [object, readonly string[]][] = [
    [{ name: "oak" }, ["name"]],
    [{ description: "new" }, ["description"]],
    [{ category: "Builders" }, ["category"]],
    [{ class: "mage" }, ["class"]],
    [{ color: "red" }, ["color"]],
    [{ lead: "cedar" }, ["lead"]],
    [{ model: { name: "large", effort: "high" } }, ["model"]],
    [{ agent: "claude-small" }, ["agent fixed"]],
    [{ folder: "~/another" }, ["folder fixed"]],
    [{ project: "two" }, ["project fixed"]],
  ];
  for (const [changes, expected] of cases) assert.deepEqual(stateOf((await compared([bot("maple", { folder: "~/maple", ...changes }), ...team.slice(1)], projects)).bots[0]), expected, JSON.stringify(changes));
  writeIn(path, "update bot set model = 'large', effort = 'high' where id = 1");
  const model = (effort: string) => compared([bot("maple", { model: { name: "large", effort } })], projects);
  assert.deepEqual([stateOf((await model("high")).bots[0]), stateOf((await model("low")).bots[0])], ["same", ["model"]]);
  assert.deepEqual((await compared(team, [{ ...project, cardPrefix: "OTHER" }])).projects[0], { state: "different", name: "one", cardPrefix: { inFile: "OTHER", here: "ONE" }, categories: [{ name: "Builders", state: "onlyHere" }] });
});

test("a name and a folder of different bots, or two bots of the file for one here, are a conflict", async (context) => {
  const { compared, root } = await here(context);
  const crossed = await compared([bot("maple", { folder: "~/biscuit" }), team[2] ?? {}]);
  assert.deepEqual(crossed.bots.map(stateOf), ["conflict", "same"]);
  assert.deepEqual(crossed.bots[0]?.state === "conflict" && crossed.bots[0].bots, [biscuit, maple]);
  assert.deepEqual((await compared([bot("oak", { folder: "~/maple" }), bot("maple", { folder: "~/new" })])).bots.map(stateOf), [["name"], "conflict", "onlyHere", "onlyHere"]);
  symlinkSync(join(root, "maple"), join(root, "link"));
  assert.deepEqual((await compared([bot("oak", { folder: "~/maple" }), bot("elm", { folder: "~/link" })])).bots.map(stateOf), ["conflict", "conflict", "onlyHere", "onlyHere"]);
});

test("a bot with the same name in another project is another bot", async (context) => {
  const { compared } = await here(context);
  const { bots } = await compared([bot("maple", { project: "two", folder: "~/new" })], [project, { name: "two", cardPrefix: "TWO", categories: [] }]);
  assert.deepEqual(bots.map(stateOf), ["onlyInFile", "onlyHere", "onlyHere", "onlyHere"]);
});

test("a folder with ~/ is found in the home of the server, and a link to a folder is the folder", async (context) => {
  const { compared, read, root } = await here(context);
  symlinkSync(join(root, "maple"), join(root, "link"));
  assert.deepEqual(stateOf((await compared([bot("maple", { folder: "~/link" })])).bots[0]), "same");
  const other = join(root, "other-home");
  mkdirSync(join(other, "link"), { recursive: true });
  const answer = await read(other);
  assert.deepEqual(answer.kind === "read" && answer.bots[0]?.state === "different" && [answer.bots[0].folder, stateOf(answer.bots[0])], [{ path: join(other, "link"), kind: "folder" }, ["folder fixed"]]);
  writeFileSync(join(root, "text"), "");
  const [file] = (await compared([bot("walnut", { folder: "~/text" })])).bots;
  assert.equal(file?.state === "onlyInFile" && file.folder.kind, "notAFolder");
});

test("a file that can't be used says why, with its path as the user wrote it", async (context) => {
  const { refused, read, write, file, root } = await here(context);
  assert.deepEqual(await refused(), ["setup.json doesn't exist."]);
  symlinkSync(join(root, "good.json"), file);
  assert.deepEqual(await refused(), ["setup.json is a link to a file that doesn't exist."]);
  writeFileSync(join(root, "good.json"), JSON.stringify(setupOf(team)));
  assert.equal((await read()).kind, "read");
  rmSync(file);
  mkdirSync(file);
  assert.deepEqual(await refused(), ["setup.json isn't a file."]);
  rmSync(file, { recursive: true });
  const text = JSON.stringify(setupOf(team));
  write(text.padEnd(largestSetup, " "));
  assert.equal((await read()).kind, "read");
  assert.deepEqual(await refused(text.padEnd(largestSetup + 1, " ")), ["setup.json has more than 1 MB."]);
  assert.deepEqual(await refused(text.slice(0, -9)), ["setup.json isn't a whole JSON in UTF-8. It may have been cut."]);
  assert.deepEqual(await refused({ ...setupOf(team), format: "agents-guild-team" }), ['setup.json isn\'t of this format: its "format" must be "agents-guild-setup".']);
  assert.deepEqual(await refused({ ...setupOf(team), permissions: [] }), ['setup.json has the field "permissions", which this version doesn\'t know']);
  assert.deepEqual(await refused(setupOf([bot("maple", { permissions: ["start cards"] })])), ['setup.json: bots[0] has the field "permissions", which this version doesn\'t know']);
});

test("a file that contradicts itself is refused with each place", async (context) => {
  const { refused } = await here(context);
  const bots = [bot("maple", { category: "none" }), bot("maple", { folder: "~/maple" }), bot("oak", { project: "two" }), bot("elm", { category: "builders" })];
  assert.deepEqual(await refused(setupOf(bots, [{ ...project, categories: ["Builders", "BUILDERS"] }, { ...project }])), [
    "setup.json: projects[1].name is the name of another project",
    "setup.json: projects[1].cardPrefix is the prefix of another project",
    "setup.json: projects[0].categories[1] is the name of another category of this project",
    "setup.json: bots[1].name is the name of another bot of this project",
    "setup.json: bots[1].folder is the folder of another bot",
    "setup.json: bots[0].category isn't a category of its project in the file",
    "setup.json: bots[2].project is a project that isn't in the file",
    "setup.json: bots[3].category isn't a category of its project in the file",
  ]);
  for (const folder of ["~", "~/", "~/../a", "maple", "$HOME/a", "~maple/a", "/a/"]) assert.match((await refused(setupOf([bot("maple", { folder })])))[0] ?? "", /^setup\.json: bots\[0\]\.folder isn't a whole path/, folder);
});

test("a file without the lead says nothing about it, and one with it is compared by name", async (context) => {
  const { compared, team: open } = await here(context);
  assert.equal(open().store.chooseLead(maple, 1, cedar).kind, "chosen");
  const { lead: _lead, ...before } = bot("maple");
  const states = async (first: object) => stateOf((await compared([first, ...team.slice(1)])).bots[0]);
  assert.deepEqual([await states(before), await states(bot("maple", { lead: "cedar" })), await states(bot("maple")), await states(bot("maple", { lead: "walnut" }))], ["same", "same", ["lead"], ["lead"]]);
});

test("a file where a bot leads itself is refused with each bot of the circle, and the same name in another project is no circle", async (context) => {
  const { refused, compared } = await here(context);
  const two = { name: "two", cardPrefix: "TWO", categories: [] };
  assert.deepEqual(await refused(setupOf([bot("maple", { lead: "maple" }), bot("oak", { lead: "elm" }), bot("elm", { lead: "ash" }), bot("ash", { lead: "elm" }), bot("fir", { lead: "" })])), ["setup.json: bots[4].lead isn't a name that the page accepts"]);
  assert.deepEqual(await refused(setupOf([bot("maple", { lead: "maple" }), bot("oak", { lead: "elm" }), bot("elm", { lead: "ash" }), bot("ash", { lead: "elm" })])), [0, 2, 3].map((index) => `setup.json: bots[${index}].lead makes the bot lead itself, directly or through others`));
  assert.equal((await compared([bot("maple", { lead: "oak" }), bot("oak", { project: "two", lead: "maple" })], [project, two])).bots.length, 4);
});

test("a file that others can write is read, with a warning", async (context) => {
  const { compared, read, file } = await here(context);
  assert.equal((await compared(team)).warning, null);
  chmodSync(file, 0o666);
  const { kind, warning } = { warning: null, ...(await read()) };
  assert.equal(kind, "read");
  assert.match(warning ?? "", /^setup\.json: who writes in this file proposes .* Run: chmod go-w /);
});

test("two readings change nothing in the database, and without team.setup there is nothing to read", async (context) => {
  const { compared, read, path, team: open } = await here(context);
  const before = withDatabase(path, countsOf);
  const first = await compared([bot("walnut"), bot("oak", { folder: "~/maple", description: "new" })]);
  assert.deepEqual([await read(), withDatabase(path, countsOf)], [first, before]);
  const { store, models } = open();
  assert.deepEqual(store.bots(1).map(({ name, description }) => [name, description]), [["maple", ""], ["biscuit", ""], ["cedar", ""]]);
  assert.deepEqual(await createTeamSetup({ setup: null, files: createSetupFiles(), store, models, home: "/", writersOf })(), { kind: "none" });
});
