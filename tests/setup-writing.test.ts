import assert from "node:assert/strict";
import { mkdirSync, realpathSync, renameSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { WrittenSetupAnswer } from "../contract/setup-writing.ts";
import { createSetupFiles } from "../server/adapters/files/setup-files.ts";
import { countsOf } from "../server/adapters/sqlite/rows.ts";
import type { SetupFiles } from "../server/core/ports/team-setup.ts";
import { compareSetup } from "../server/core/team/setup-comparison.ts";
import { readSetup } from "../server/core/team/setup-file.ts";
import { createSetupWriting } from "../server/core/team/setup-writing.ts";
import { createTeamSetup } from "../server/core/team/team-setup.ts";
import { setupWritingRoute } from "../server/http/setup-writing.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { withDatabase, writeIn } from "./team-folders.ts";

const plain = { project: "one", category: null, description: "", agent: "claude", model: null, class: null, color: null, lead: null };
const bot = (name: string, changes: object = {}) => ({ ...plain, name, folder: `~/${name}`, ...changes });

function read({ text }: WrittenSetupAnswer) {
  const answer = readSetup(Buffer.from(text), "setup.json");
  if (answer.kind === "refused") return assert.fail(answer.problems.join("\n"));
  const { projects, bots } = answer.file;
  return { projects, bots };
}

// The home of the user has the folders of maple (1), biscuit (2) and cedar (3), all of the project one.
async function here(context: TestContext) {
  const world = await place(context, { starters: [] });
  const root = realpathSync(join(world.path, "../.."));
  const ask = async (home = root, files: SetupFiles = createSetupFiles()) => {
    const { store, models } = world.team();
    return setupWritingRoute(createSetupWriting({ files, store, models, home })).answer({} as never);
  };
  const write = async (home?: string) => {
    const { status, body } = await ask(home);
    assert.equal(status, 200);
    return body as WrittenSetupAnswer;
  };
  const out = async () => (await write()).botsLeftOut.map(({ bot: id, because }) => [id, because.kind]);
  return { ...world, root, ask, write, out };
}

test("a team that is written gives the same projects, categories and bots in an empty team", async (context) => {
  const { team, path, root, write } = await here(context);
  const { store, models } = team();
  store.createProject({ name: "two", cardPrefix: "TWO" });
  store.createProject({ name: "empty", cardPrefix: "EMPTY" });
  store.createCategory(1, 1, "writers");
  store.createCategory(1, 2, "Builders");
  const [writers] = store.categories()[0]?.categories ?? [];
  assert.equal(store.chooseCategory(maple, 3, writers?.id ?? 0).kind, "saved");
  mkdirSync(join(root, "deep/walnut"), { recursive: true });
  store.createBot({ project: 2, name: "maple", agent: "other", folder: join(root, "deep/walnut"), description: 'Says "é" 🌱', reusesFolder: false, class: "druid", color: "green" }, 1);
  writeIn(path, "update bot set model = 'large', effort = 'high' where id = 2");
  assert.equal(store.chooseLead(maple, 1, 3).kind, "chosen");
  const written = await write();
  const expected = {
    projects: [{ name: "one", cardPrefix: "ONE", categories: ["writers", "Builders"] }, { name: "two", cardPrefix: "TWO", categories: [] }, { name: "empty", cardPrefix: "EMPTY", categories: [] }],
    bots: [bot("maple", { category: "writers", lead: "cedar" }), bot("biscuit", { model: { name: "large", effort: "high" } }), bot("cedar"), bot("maple", { project: "two", agent: "other", folder: "~/deep/walnut", description: 'Says "é" 🌱', class: "druid", color: "green" })],
  };
  assert.deepEqual(read(written), expected);
  assert.deepEqual([written.projectsLeftOut, written.botsLeftOut], [[], []]);
  const inEmpty = compareSetup(read(written), { projects: [], bots: [], removed: [] }, []);
  assert.deepEqual([inEmpty.projects.map(({ state }) => state), inEmpty.bots.map(({ state }) => state)], [Array(3).fill("onlyInFile"), Array(4).fill("onlyInFile")]);
  const file = join(root, "setup.json");
  writeFileSync(file, written.text);
  const again = await createTeamSetup({ setup: { written: "setup.json", path: file }, files: createSetupFiles(), store, models, home: root, writersOf: async () => null })();
  assert.deepEqual(again.kind === "read" && [...again.projects, ...again.bots].map(({ state }) => state), Array(7).fill("same"));
});

test("only a folder inside the home begins with ~/, also when the home is a link", async (context) => {
  const { root, write } = await here(context);
  const folders = async (home: string) => read(await write(home)).bots.map(({ folder }) => folder);
  const whole = ["maple", "biscuit", "cedar"].map((name) => join(root, name));
  assert.deepEqual(await folders(join(root, "map")), whole);
  assert.deepEqual(await folders(join(root, "maple")), whole, "the home itself has no short form");
  assert.deepEqual(await folders("/"), whole.map((folder) => `~${folder}`));
  symlinkSync(root, join(root, "link"));
  assert.deepEqual(await folders(join(root, "link")), ["~/maple", "~/biscuit", "~/cedar"]);
});

test("a bot whose folder can't be used stays out, with the reason, and a removed one is in no list", async (context) => {
  const { root, team, write, out } = await here(context);
  assert.deepEqual(await out(), []);
  renameSync(join(root, "maple"), join(root, "moved"));
  assert.deepEqual((await write()).botsLeftOut, [{ bot: maple, project: "one", name: "maple", folder: join(root, "maple"), because: { kind: "missing" } }]);
  symlinkSync(join(root, "moved"), join(root, "maple"));
  rmdirSync(join(root, "biscuit"));
  writeFileSync(join(root, "biscuit"), "");
  assert.deepEqual(await out(), [[maple, "isLink"], [biscuit, "notAFolder"]]);
  assert.deepEqual(read(await write()).bots, [bot("cedar")]);
  team().store.removeBot(cedar, 5);
  const written = await write();
  assert.deepEqual([read(written).bots, written.botsLeftOut.length, written.text.includes("cedar")], [[], 2, false]);
});

test("a folder that can't be read is a reason too", async (context) => {
  const { ask, root } = await here(context);
  const files = createSetupFiles();
  const { body } = await ask(root, { ...files, stateOf: async (folder) => (folder.endsWith("cedar") ? { realPath: folder, kind: "unreadable" } : files.stateOf(folder)) });
  assert.deepEqual((body as WrittenSetupAnswer).botsLeftOut.map(({ bot: id, because }) => [id, because.kind]), [[cedar, "unreadable"]]);
});

test("a value that the reader refuses leaves out only its bot or its project", async (context) => {
  const { team, path, root, write } = await here(context);
  team().store.createProject({ name: " two", cardPrefix: "TWO" });
  mkdirSync(join(root, "oak"));
  team().store.createBot({ project: 2, name: "oak", agent: "claude", folder: join(root, "oak"), description: "", reusesFolder: false }, 1);
  writeIn(path, "update bot set description = 'one' || char(7) where id = 1");
  const written = await write();
  assert.deepEqual(read(written), { projects: [{ name: "one", cardPrefix: "ONE", categories: [] }], bots: [bot("biscuit"), bot("cedar")] });
  assert.deepEqual(written.projectsLeftOut, [{ name: " two", problems: ["name is empty, or has a space at one end"] }]);
  assert.deepEqual(written.botsLeftOut.map(({ name, because }) => [name, because]), [["maple", { kind: "notAccepted", problems: ["description has a control character"] }], ["oak", { kind: "projectLeftOut" }]]);
});

test("the file has no permission, card or message, and writing it changes nothing", async (context) => {
  const { team, path, create, write } = await here(context);
  const { board } = team();
  for (const give of [board.setManager, board.setStarter, board.setOperator, board.setOrganizer, board.setModelChanger, board.setRecorder]) give(maple, true, 1);
  create();
  writeIn(path, "insert into message (project, author, text, created_ms) values (1, 'user', 'a secret text', 1)");
  const before = withDatabase(path, countsOf);
  const { text } = await write();
  assert.deepEqual(withDatabase(path, countsOf), before);
  const file: Readonly<Record<string, unknown>> = JSON.parse(text);
  assert.deepEqual(Object.keys(file), ["format", "version", "projects", "bots"]);
  assert.deepEqual([file["projects"], file["bots"]], [[{ name: "one", cardPrefix: "ONE", categories: [] }], [bot("maple"), bot("biscuit"), bot("cedar")]]);
});

test("a team larger than the reader accepts is refused", async (context) => {
  const { ask, path, root } = await here(context);
  const add = (from: number, to: number) => writeIn(path, `with recursive n(i) as (select ${from} union all select i + 1 from n where i < ${to}) insert into bot (project, name, agent, folder, description, created_ms) select 1, 'b' || i, 'claude', '/b/' || i, replace(hex(zeroblob(150)), '0', '🌱'), 1 from n`);
  const files: SetupFiles = { ...createSetupFiles(), stateOf: async (folder) => ({ realPath: folder, kind: "folder" }) };
  add(1, 600);
  assert.equal((await ask(root, files)).status, 200);
  add(601, 900);
  const { status, body } = await ask(root, files);
  assert.deepEqual([status, (body as { readonly error: { readonly code: string } }).error.code], [409, "setup_too_large"]);
});
