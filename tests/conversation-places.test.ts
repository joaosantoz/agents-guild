import assert from "node:assert/strict";
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaudeBackground } from "../server/adapters/claude/background.ts";
import { createClaudeConversations } from "../server/adapters/claude/conversations.ts";
import { createClaudePlaces } from "../server/adapters/claude/places.ts";
import { createClaudeRest } from "../server/adapters/claude/rest.ts";
import { receiptStart } from "../server/core/ports/conversations.ts";
import { claude, header, since } from "./conversation-kinds.ts";
import { temporaryFolder } from "./team-folders.ts";

const id = "0a1b2c3d-0000-4000-8000-000000000001";
const cleared = "0a1b2c3d-0000-4000-8000-000000000002";
const receipt = "a".repeat(32);
const lines = [claude.received(header("one")), claude.toolResult(`${receiptStart}${receipt}`), ...claude.reply("answer")];

// The bot worked in "older", and its folder is now "newer".
function moved(context: TestContext) {
  const home = temporaryFolder(context);
  const [older, newer] = [join(home, "older"), join(home, "newer")];
  mkdirSync(newer);
  const root = join(home, ".claude", "projects");
  const placeOf = (folder: string) => join(root, folder.replace(/[^a-zA-Z0-9]/g, "-"));
  const write = (folder: string, conversation: string, written: readonly unknown[] = lines) => {
    mkdirSync(placeOf(folder), { recursive: true });
    const path = join(placeOf(folder), `${conversation}.jsonl`);
    writeFileSync(path, written.map((line) => `${JSON.stringify(line)}\n`).join(""));
    return path;
  };
  const clock = { now: 0 };
  const places = createClaudePlaces(home, () => clock.now);
  return { clock, home, root, older, newer, placeOf, write, places, conversations: createClaudeConversations(home, places) };
}

const unknown = /It isn't known which file/;

test("a conversation in the place of the older folder is read by its id, in each reader", async (context) => {
  const { home, older, newer, write, places, conversations } = moved(context);
  const path = write(older, id);
  assert.equal(await conversations.exists(newer, id), true);
  assert.equal((await conversations.read(newer, id, null)).entries.some((entry) => entry.kind === "reply" && entry.text === "answer"), true);
  assert.ok((await conversations.readPage(newer, id, null, "back")).entries.length > 0);
  assert.ok(await createClaudeBackground(home, places).endOf(newer, id));
  assert.equal((await createClaudeRest(home, places).receivedAfter(newer, id, 0)).length, 1);
  assert.equal(await places.fileOf(newer, id), path);
});

test("the place of the present folder comes first, also when the file appears there later", async (context) => {
  const { older, newer, write, places } = moved(context);
  const other = write(older, id);
  assert.equal(await places.fileOf(newer, id), other);
  const own = write(newer, id);
  assert.equal(await places.fileOf(newer, id), own);
});

test("a mark and a receipt are searched in the last conversation and in the present place, and in no other", async (context) => {
  const { older, newer, write, conversations } = moved(context);
  write(older, id);
  const find = async (last?: string | null) => (await conversations.find(newer, "one", since, last))?.conversation ?? null;
  const findReceipt = async (last?: string | null) => (await conversations.findReceipt?.(newer, receipt, since, last))?.conversation ?? null;
  assert.deepEqual([await find(id), await findReceipt(id)], [id, id]);
  assert.deepEqual([await find(), await find(null), await find(cleared), await findReceipt()], [null, null, null, null]);
  write(newer, cleared, [claude.received(header("two"))]);
  assert.equal((await conversations.find(newer, "two", since, id))?.conversation, cleared);
});

test("with the file in two other places, or a link, nobody knows, and nothing is guessed", async (context) => {
  const { home, older, newer, write, placeOf, conversations } = moved(context);
  write(older, id);
  write(join(home, "copy"), id);
  await assert.rejects(conversations.exists(newer, id), unknown);
  await assert.rejects(conversations.find(newer, "one", since, id), unknown);
  symlinkSync(write(older, cleared), join(placeOf(join(home, "copy")), `${cleared}.jsonl`));
  rmSync(join(placeOf(older), `${cleared}.jsonl`));
  await assert.rejects(conversations.exists(newer, cleared), unknown);
});

test("a place that can't be read is not the same as a missing file", { skip: process.getuid?.() === 0 }, async (context) => {
  const { older, newer, write, placeOf, conversations } = moved(context);
  write(older, id);
  chmodSync(placeOf(older), 0);
  try {
    await assert.rejects(conversations.exists(newer, id), { code: "EACCES" });
  } finally {
    chmodSync(placeOf(older), 0o700);
  }
  assert.equal(await conversations.exists(newer, id, true), true);
});

test("only a name with the form of an id is searched in the other places, and a linked place isn't entered", async (context) => {
  const { home, root, older, newer, write, conversations } = moved(context);
  write(older, "notes");
  assert.equal(await conversations.exists(newer, "notes"), false);
  await assert.rejects(conversations.exists(newer, `../${id}`), /isn't valid/);
  mkdirSync(join(home, "outside"));
  writeFileSync(join(home, "outside", `${id}.jsonl`), "{}\n");
  symlinkSync(join(home, "outside"), join(root, "linked"));
  assert.equal(await conversations.exists(newer, id), false);
});

test("the other places are searched once, until an opening looks again", async (context) => {
  const { home, older, newer, write, placeOf, conversations } = moved(context);
  assert.equal(await conversations.exists(newer, id), false);
  write(older, id);
  assert.equal(await conversations.exists(newer, id), false);
  assert.equal(await conversations.exists(newer, id, true), true);
  renameSync(placeOf(older), placeOf(join(home, "third")));
  assert.equal(await conversations.exists(newer, id), false);
  assert.equal(await conversations.exists(newer, id, true), true);
});

test("a failure is kept for a minute, and then the other places are searched again without an opening", async (context) => {
  const { clock, home, older, newer, write, conversations } = moved(context);
  write(older, id);
  const copy = write(join(home, "copy"), id);
  await assert.rejects(conversations.exists(newer, id), unknown);
  rmSync(copy);
  clock.now = 59_999;
  await assert.rejects(conversations.exists(newer, id), unknown);
  clock.now = 60_000;
  assert.equal(await conversations.exists(newer, id), true);
});

test("a file that leaves the present place is searched anew", async (context) => {
  const { older, newer, write, placeOf, conversations } = moved(context);
  assert.equal(await conversations.exists(newer, id), false);
  write(newer, id);
  assert.equal(await conversations.exists(newer, id), true);
  renameSync(placeOf(newer), placeOf(older));
  assert.equal(await conversations.exists(newer, id), true);
});
