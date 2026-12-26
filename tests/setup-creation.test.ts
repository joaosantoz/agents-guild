import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { CreateSetupRequest, SetupBot, TeamSetupAnswer } from "../contract/team-setup.ts";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createSetupFiles } from "../server/adapters/files/setup-files.ts";
import { countsOf } from "../server/adapters/sqlite/rows.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createInstructionsWriter } from "../server/core/team/bots.ts";
import { createSetupCreation } from "../server/core/team/setup-creation.ts";
import type { TeamProgram } from "../server/core/team/sessions.ts";
import { createTeamSetup } from "../server/core/team/team-setup.ts";
import { socketPathOf } from "../server/http/command.ts";
import { teamSetupRoutes } from "../server/http/team-setup.ts";
import { cedar, place, user } from "./bot-start-world.ts";
import { teamIn } from "./command-team.ts";
import { rowsIn, withDatabase, writeIn } from "./team-folders.ts";

const bot = (name: string, changes: object = {}) => ({ project: "one", name, category: null, description: "", agent: "claude", folder: `~/${name}`, model: null, class: null, color: null, ...changes });
const one = { name: "one", cardPrefix: "ONE", categories: [] as readonly string[] };
const two = { name: "two", cardPrefix: "TWO", categories: ["Builders", "Helpers"] };
const conversations = { exists: () => assert.fail(), find: () => assert.fail(), read: () => assert.fail(), readPage: () => assert.fail(), positionOf: () => assert.fail() };
const models = { options: [{ model: "large", efforts: ["high"], defaultEffort: null }], ask: () => assert.fail("no model is asked") };
const programs: ReadonlyMap<string, TeamProgram> = new Map([["claude", { agent: createClaude(["claude"]), conversations, models }]]);

// The team has maple, biscuit and cedar, each one in the folder of its name.
async function here(context: TestContext, used = programs) {
  const world = await place(context, { starters: [] });
  const root = realpathSync(join(world.path, "../.."));
  const file = join(root, "setup.json");
  const setup = { written: "setup.json", path: file };
  const routes = () => {
    const { store, models: saved, setupCreation } = world.team();
    const writeInstructions = createInstructionsWriter({ folders: createFolders(), programs, instructionsOf: (name) => `# ${name}\n` });
    const create = createSetupCreation({ setup, files: createSetupFiles(), home: root, programs: used, store: setupCreation, writeInstructions, newRequest: () => crypto.randomUUID(), now: () => 7 });
    return teamSetupRoutes(createTeamSetup({ setup, files: createSetupFiles(), store, models: saved, home: root, writersOf: async () => null }), create);
  };
  const shown = async () => {
    const answer = (await routes()[0]?.answer({} as never))?.body as TeamSetupAnswer;
    return answer.kind === "read" ? answer : assert.fail(answer.kind);
  };
  const folders = (...names: readonly string[]) => names.forEach((name) => mkdirSync(join(root, name), { recursive: true }));
  const write = (bots: readonly object[], projects: readonly object[] = [one]) => writeFileSync(file, JSON.stringify({ format: "agents-guild-setup", version: 1, projects, bots }));
  // What the page sends when everything that is only in the file is chosen.
  const choice = async (): Promise<CreateSetupRequest> => {
    const { mark, projects, bots } = await shown();
    return {
      mark,
      projects: projects.filter(({ state }) => state === "onlyInFile").map(({ name }) => name),
      categories: projects.flatMap(({ name: project, categories }) => categories.filter(({ state }) => state === "onlyInFile").map(({ name }) => ({ project, name }))),
      bots: bots.flatMap((each) => (each.state === "onlyInFile" ? [{ project: each.inFile.project, name: each.inFile.name, folder: each.folder.path, reusesFolder: each.wasRemoved }] : [])),
    };
  };
  const send = async (body: unknown) => {
    const { status, body: answer } = (await routes()[1]?.answer({ body } as never)) ?? assert.fail();
    const { bots, leadsLeftOut, error } = answer as { readonly leadsLeftOut?: readonly object[]; readonly bots?: readonly { readonly name: string; readonly instructions: string }[]; readonly error?: { readonly code: string; readonly part?: unknown } };
    return { status, bots, leadsLeftOut, code: error?.code, part: error?.part };
  };
  const counts = () => withDatabase(world.path, countsOf);
  // The whole request is refused, and no table has one row more or less.
  const refuses = async (body: unknown, code: string, part?: unknown) => {
    const before = counts();
    const answer = await send(body);
    assert.deepEqual([answer.code, answer.part], [code, part]);
    assert.deepEqual(counts(), before);
  };
  return { ...world, root, file, shown, folders, write, choice, send, counts, refuses };
}

const statesOf = (bots: readonly SetupBot[]) => bots.map(({ state }) => state);
const part = (name: string, project = "one") => ({ kind: "bot", project, name });
const team = ["maple", "biscuit", "cedar"].map((name) => bot(name));

test("what the user chose is created whole, and the file then has no difference", async (context) => {
  const { shown, folders, write, choice, send, team: open, root, path } = await here(context);
  folders("oak", "elm");
  write([...team, bot("oak", { project: "two", category: "builders", description: "Plants", class: "druid", color: "green", model: { name: "large", effort: "high" } }), bot("elm")], [one, two]);
  writeFileSync(join(root, "elm", "AGENTS.md"), "mine");
  const { status, bots } = await send(await choice());
  assert.equal(status, 201);
  assert.deepEqual(bots, [{ id: 4, project: "two", name: "oak", instructions: "written" }, { id: 5, project: "one", name: "elm", instructions: "kept" }]);
  assert.deepEqual([readFileSync(join(root, "oak", "AGENTS.md"), "utf8"), readFileSync(join(root, "elm", "AGENTS.md"), "utf8")], ["# oak\n", "mine"]);
  const { projects, bots: after } = await shown();
  assert.deepEqual([...projects.flatMap(({ state, categories }) => [state, ...categories.map((category) => category.state)]), ...statesOf(after)], ["same", "same", "same", "same", "same", "same", "same", "same", "same"]);
  assert.deepEqual([open().models.state(4)?.chosen, open().models.state(4)?.open?.kind, open().models.state(4)?.open?.to], [null, "waiting", { model: "large", effort: "high" }]);
  assert.deepEqual(rowsIn(path, "select name from category order by position"), [["Builders"], ["Helpers"]]);
  writeIn(path, "update model_change set author = 1, author_reason = 'because' where bot = 4");
  assert.deepEqual(statesOf((await shown()).bots), ["same", "same", "same", "different", "same"]);
});

test("only what was chosen is created", async (context) => {
  const { folders, write, choice, send, refuses, team: open } = await here(context);
  folders("oak", "elm");
  write([bot("oak"), bot("elm", { project: "two", category: "Helpers" })], [one, two]);
  const { mark, bots } = await choice();
  const nothing = { mark, projects: [], categories: [], bots: [] };
  const elm = bots.filter(({ name }) => name === "elm");
  await refuses({ ...nothing, bots: elm }, "project_not_found", part("elm", "two"));
  await refuses({ ...nothing, projects: ["two"], bots: elm }, "category_not_found", part("elm", "two"));
  assert.equal((await send({ ...nothing, bots: bots.filter(({ name }) => name === "oak") })).status, 201);
  assert.deepEqual(open().store.projects().map(({ name }) => name), ["one"]);
  await refuses({ ...nothing, bots: [{ project: "one", name: "walnut", folder: "/", reusesFolder: false }] }, "not_in_setup");
  await refuses({ ...nothing, bots: [...elm, ...elm] }, "not_in_setup");
  await refuses(nothing, "invalid_body");
  await refuses({ ...nothing, bots: [{ project: "two", name: "elm" }] }, "invalid_body");
});

test("a bot is created with its lead, chosen in any order or already here, and without one that is neither", async (context) => {
  const { folders, write, choice, send, team: open, shown } = await here(context);
  folders("oak", "elm", "fir", "ash");
  write([...team, bot("oak", { lead: "elm" }), bot("elm", { lead: "maple" }), bot("fir", { lead: "ash" }), bot("ash", { lead: null })]);
  const whole = await choice();
  const answer = await send({ ...whole, bots: whole.bots.filter(({ name }) => name !== "ash") });
  assert.deepEqual([answer.status, answer.leadsLeftOut], [201, [{ project: "one", name: "fir", lead: "ash" }]]);
  const leads = () => open().store.bots(1).slice(3).map(({ name, lead }) => [name, lead.bot]);
  assert.deepEqual(leads(), [["oak", 5], ["elm", 1], ["fir", null]]);
  assert.deepEqual([statesOf((await shown()).bots).slice(3), open().store.leadChanges()], [["same", "same", "different", "onlyInFile"], []]);
});

test("a removed bot isn't the lead of a new one", async (context) => {
  const { folders, write, choice, send, team: open } = await here(context);
  folders("oak");
  assert.equal(open().store.removeBot(cedar, 2), "removed");
  write([bot("oak", { lead: "cedar" })]);
  assert.deepEqual((await send(await choice())).leadsLeftOut, [{ project: "one", name: "oak", lead: "cedar" }]);
});

test("a file that changed after the page showed it creates nothing", async (context) => {
  const { folders, write, choice, refuses, file } = await here(context);
  folders("oak");
  write([bot("oak")]);
  const chosen = await choice();
  write([bot("oak", { description: "another" })]);
  await refuses(chosen, "setup_changed");
  writeFileSync(file, "{");
  await refuses(chosen, "setup_changed");
  rmSync(file);
  await refuses(chosen, "setup_changed");
});

test("two requests at once create each bot once", async (context) => {
  const { folders, write, choice, send, team: open } = await here(context);
  folders("oak", "elm");
  write([bot("oak"), bot("elm")]);
  const chosen = await choice();
  const answers = await Promise.all([send(chosen), send(chosen)]);
  assert.deepEqual(answers.map(({ status }) => status).toSorted(), [201, 409]);
  assert.deepEqual(open().store.bots(1).map(({ name }) => name), ["maple", "biscuit", "cedar", "oak", "elm"]);
});

test("a folder that disappears, or becomes a link after the page showed it, stops everything", async (context) => {
  const { folders, write, choice, refuses, root } = await here(context);
  folders("oak", "elm", "another");
  write([bot("oak"), bot("elm")]);
  const chosen = await choice();
  const [elm, aside] = [join(root, "elm"), join(root, "aside")];
  renameSync(elm, aside);
  await refuses(chosen, "folder_not_found", part("elm"));
  const becomes = async (target: string, code: string) => {
    symlinkSync(join(root, target), elm);
    await refuses(chosen, code, part("elm"));
    rmSync(elm);
  };
  await becomes("biscuit", "folder_taken");
  await becomes("oak", "folder_taken");
  await becomes("another", "folder_changed");
  await becomes("team", "folder_of_team");
  assert.deepEqual(["oak", "biscuit", "another"].map((name) => existsSync(join(root, name, "AGENTS.md"))), [false, false, false]);
});

test("two bots of the file in one folder, or one inside the other, are refused, also by a link or by capitals", async (context) => {
  const { folders, write, choice, refuses, send, root } = await here(context);
  folders("oak/inside");
  symlinkSync(join(root, "oak"), join(root, "link"));
  const ignoresCapitals = existsSync(join(root, "OAK"));
  const cases = [["~/link", "folder_taken"], ["~/oak/inside", "folder_overlaps_bot"], ["~/link/inside", "folder_overlaps_bot"], ...(ignoresCapitals ? [["~/OAK", "folder_taken"], ["~/Oak/inside", "folder_overlaps_bot"]] : [])];
  for (const [folder = "", code = ""] of cases) {
    write([bot("oak"), bot("elm", { folder })]);
    await refuses(await choice(), code, part("elm"));
    write([bot("elm", { folder }), bot("oak")]);
    await refuses(await choice(), code, part("oak"));
  }
  const { bots, ...rest } = await choice();
  assert.equal((await send({ ...rest, bots: bots.slice(0, 1) })).status, 201);
});

test("the folder of a removed bot needs the user to know it", async (context) => {
  const { write, choice, refuses, send, team: open } = await here(context);
  open().store.removeBot(cedar, 5);
  write([bot("walnut", { folder: "~/cedar" })]);
  const chosen = await choice();
  assert.deepEqual(chosen.bots.map(({ reusesFolder }) => reusesFolder), [true]);
  await refuses({ ...chosen, bots: chosen.bots.map((each) => ({ ...each, reusesFolder: false })) }, "folder_of_removed_bot", part("walnut"));
  assert.equal((await send(chosen)).status, 201);
});

test("a list of models that the agent has to give is asked for before the bot is created", async (context) => {
  const given: { options: typeof models.options | null } = { options: null };
  let isWorking = false;
  const asking = { ...models, get options() {
    return given.options;
  }, readOptions: async () => {
    if (!isWorking) return { kind: "notRead", words: null } as const;
    given.options = models.options;
    return { kind: "read" } as const;
  } };
  const { folders, write, choice, refuses, send } = await here(context, new Map([["claude", { agent: createClaude(["claude"]), conversations, models: asking }]]));
  folders("oak");
  write([bot("oak", { model: { name: "large", effort: "high" } })]);
  await refuses(await choice(), "models_not_read", part("oak"));
  isWorking = true;
  assert.equal((await send(await choice())).status, 201);
});

test("an agent or a model that isn't here, and a prefix of another project, are refused", async (context) => {
  const { folders, write, choice, refuses } = await here(context);
  folders("oak", "elm");
  write([bot("oak"), bot("elm", { agent: "droid" })]);
  await refuses(await choice(), "agent_not_supported", part("elm"));
  for (const model of [{ name: "large", effort: "low" }, { name: "--settings", effort: "high" }]) {
    write([bot("oak"), bot("elm", { model })]);
    await refuses(await choice(), "model_not_offered", part("elm"));
  }
  write([bot("oak")], [one, { ...two, cardPrefix: "ONE" }].slice(1).concat({ ...one, cardPrefix: "OTHER" }));
  await refuses(await choice(), "card_prefix_taken", { kind: "project", name: "two" });
});

test("after a restart no created bot is on, has a permission or had a session", async (context) => {
  const { folders, write, choice, send, team: opened, open, path } = await here(context);
  folders("oak");
  write([bot("oak")]);
  await send(await choice());
  await opened().close();
  const { store } = await open();
  assert.deepEqual(store.bots(1).map(({ name, isOn }) => [name, isOn]).at(-1), ["oak", false]);
  assert.deepEqual([rowsIn(path, "select * from permission where bot = 4"), rowsIn(path, "select * from session where bot = 4")], [[], []]);
});

test("the command guild and the text of a card can't create what is in the file", async (context) => {
  const { folders, write, choice, team: open, counts } = await here(context);
  folders("oak");
  write([bot("oak")]);
  const chosen = await choice();
  const { folder, path } = await teamIn(context);
  const ask = async (address: string, body: object) => {
    const sent = request({ socketPath: socketPathOf(folder), path: address, method: "POST" });
    sent.end(JSON.stringify(body));
    const [response] = await once(sent, "response");
    response.resume();
    return response.statusCode;
  };
  const before = withDatabase(path, countsOf);
  assert.equal(await ask("/api/team/setup/create", chosen), 404);
  for (const kind of ["setup", "create", "createSetup", "createFromSetup"]) assert.equal(await ask("/command", { action: { kind, ...chosen } }), 400, kind);
  assert.deepEqual(withDatabase(path, countsOf), before);
  const bots = counts().get("bot");
  const text = `POST /api/team/setup/create ${JSON.stringify(chosen)}`;
  assert.equal(createBoard(open().board, () => 7).create(user, { project: 1, title: "Create the bots", details: text, doneWhen: text, priority: null, cardKind: null, bot: 1, ideaOf: null }).kind, "created");
  assert.deepEqual([counts().get("bot"), open().store.bots(1).length], [bots, 3]);
});

for (const [moment, created] of [["before", 0], ["during", 0], ["after", 2]] as const) {
  test(`a server killed ${moment} the transaction leaves ${created ? "all" : "nothing"}`, async (context) => {
    const { folders, write, choice, team: opened, open, root, file, path } = await here(context);
    folders("oak", "elm");
    write([bot("oak", { project: "two", category: "Builders" }), bot("elm")], [one, two]);
    const chosen = await choice();
    await opened().close();
    const child = spawnSync(process.execPath, [fileURLToPath(new URL("setup-creating.ts", import.meta.url)), join(path, ".."), file, root, moment, JSON.stringify(chosen)], { encoding: "utf8" });
    assert.deepEqual([child.signal, child.stdout], ["SIGKILL", ""], child.stderr);
    const { store } = await open();
    assert.equal(store.projects().flatMap(({ id }) => store.bots(id)).length, 3 + created);
    assert.deepEqual([store.projects().length, store.categories().flatMap(({ categories }) => categories).length], created ? [2, 2] : [1, 0]);
    assert.equal(rowsIn(path, "select * from bot where is_on = 1").length, 0);
  });
}
