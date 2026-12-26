import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createBotCreation, createInstructionsWriter } from "../server/core/team/bots.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { temporaryFolder } from "./team-folders.ts";
import { FakeTerminals } from "./team-world.ts";

async function place(context: TestContext) {
  const folder = temporaryFolder(context);
  const work = join(folder, "ant");
  mkdirSync(work);
  const { store, sessions, close } = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => 1 });
  context.after(close);
  store.createProject({ name: "one", cardPrefix: "ONE" });
  const conversations = { exists: () => assert.fail(), find: () => assert.fail(), read: () => assert.fail(), readPage: () => assert.fail(), positionOf: () => assert.fail() };
  const programs = new Map([["claude", { agent: createClaude(["claude"]), conversations }]]);
  const create = createBotCreation({ store, sessions, programs, writeInstructions: createInstructionsWriter({ folders: createFolders(), programs, instructionsOf: (name) => `# ${name}\n` }), now: () => 1 });
  return { store, work, create, bot: { project: 1, name: "ant", agent: "claude", folder: work, description: "", reusesFolder: false } };
}

test("a new bot is off and receives its instructions", async (context) => {
  const { store, work, create, bot } = await place(context);
  assert.deepEqual(await create(bot), { kind: "created", id: 1, instructions: "written" });
  assert.deepEqual([readFileSync(join(work, "AGENTS.md"), "utf8"), readFileSync(join(work, "CLAUDE.md"), "utf8")], ["# ant\n", "@AGENTS.md\n"]);
  assert.equal(store.bots(1)[0]?.isOn, false);
});

test("a file that exists, or a link in its place, doesn't change", async (context) => {
  const { work, create, bot } = await place(context);
  const written = Buffer.from("mine\r\n\0é");
  writeFileSync(join(work, "AGENTS.md"), written);
  symlinkSync(join(work, "nowhere"), join(work, "CLAUDE.md"));
  assert.deepEqual(await create(bot), { kind: "created", id: 1, instructions: "kept" });
  assert.deepEqual(readFileSync(join(work, "AGENTS.md")), written);
  assert.equal(readlinkSync(join(work, "CLAUDE.md")), join(work, "nowhere"));
  assert.equal(existsSync(join(work, "nowhere")), false);
});

test("a bot whose folder can't be written is created, and says so", async (context) => {
  const { work, create, bot } = await place(context);
  chmodSync(work, 0o500);
  const creation = await create(bot);
  chmodSync(work, 0o700);
  assert.deepEqual(creation, { kind: "created", id: 1, instructions: "failed" });
});

test("a refused creation writes nothing, and an agent that can't be in a team is refused", async (context) => {
  const { work, create, bot } = await place(context);
  assert.deepEqual(await create({ ...bot, agent: "droid" }), { kind: "agentNotSupported" });
  assert.deepEqual(await create({ ...bot, project: 9 }), { kind: "projectNotFound" });
  assert.equal(existsSync(join(work, "AGENTS.md")), false);
});

test("Claude Code begins and resumes a conversation by its id", () => {
  const claude = createClaude(["/opt/bin/claude", "--model", "small"]);
  assert.deepEqual(claude.beginCommand("id"), ["/opt/bin/claude", "--model", "small", "--session-id", "id"]);
  assert.deepEqual(claude.resumeCommand("id"), ["/opt/bin/claude", "--model", "small", "--resume", "id"]);
  const terminal: Terminal = new FakeTerminals().add({ foregroundProgram: "claude", title: "✳ Example" });
  assert.deepEqual([claude.recognizes(terminal), claude.isProgramOf(terminal), claude.titleOf(terminal)], [true, false, "Example"]);
  assert.deepEqual(["⠐ Example", "Example", "✳ "].map((title) => claude.titleOf({ ...terminal, title })), ["Example", "Example", null]);
});
