import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { conversationsIn, createConversations } from "../server/adapters/lines/conversations.ts";
import { inTurn } from "../server/adapters/lines/turns.ts";
import { createTurnReader } from "../server/core/team/turn-reader.ts";
import { temporaryFolder } from "./team-folders.ts";

test("a reading that never ends gives its place to the next one after its limit", async () => {
  const stuck = inTurn("queue", () => new Promise(() => {}), 30);
  const next = inTurn("queue", async () => "read");
  await assert.rejects(stuck, /didn't answer in 0.03 s/);
  assert.equal(await next, "read");
});

test("the reader forgets the deliveries that aren't open any more, and only of that bot", async () => {
  const reader = createTurnReader(() => 1);
  const searched: number[] = [];
  const read = (bot: number, delivery: number) =>
    reader.read({
      bot, delivery, mark: "m", folder: "/",
      conversations: { read: async () => ({ entries: [], position: "1", startsAgain: false, hasMore: false }) },
      find: async () => {
        searched.push(delivery);
        return { conversation: "one", position: "0", arrivedAtMilliseconds: 1 };
      },
    });
  const readAll = async () => {
    await read(1, 1);
    await read(1, 2);
    await read(2, 3);
  };
  await readAll();
  reader.keepOnly(1, [2]);
  await readAll();
  assert.deepEqual(searched, [1, 2, 3, 1]);
});

test("a conversation whose file is gone is searched again, and an error of a moment proves nothing", async (context) => {
  const root = temporaryFolder(context);
  const file = join(root, "place", "one.jsonl");
  mkdirSync(join(root, "place"));
  const write = () => writeFileSync(file, `${JSON.stringify({ text: '<guild id="m" from="user">\nx\n</guild>' })}\n`);
  write();
  const conversations = createConversations({
    root, folderName: () => "place", uselessWhenLong: [], isSubagent: () => false,
    entriesOf: (line, atMilliseconds) => [{ kind: "received", id: "1", atMilliseconds, text: String(line["text"]) }],
  });
  const isBroken = { now: false };
  const reader = createTurnReader(() => 1);
  const read = () =>
    reader.read({
      bot: 1, delivery: 1, mark: "m", folder: root,
      conversations: { read: (...asked) => (isBroken.now ? Promise.reject(new Error("a moment")) : conversations.read(...asked)) },
      find: () => conversations.find(root, "m", 0),
    });
  assert.equal((await read())?.turn.kind, "open");
  isBroken.now = true;
  await assert.rejects(read, /a moment/);
  isBroken.now = false;
  assert.equal((await read())?.turn.kind, "open");
  rmSync(file);
  await assert.rejects(read);
  assert.equal(await read(), null);
});

test("an agent can keep each conversation in a place that its folder doesn't tell", async (context) => {
  const root = temporaryFolder(context);
  const pathOf = (conversation: string) => join(root, conversation, "log.jsonl");
  const asked: string[] = [];
  for (const [conversation, text] of [["one", "first"], ["two", '<guild id="m" from="user">\nx\n</guild>']] as const) {
    mkdirSync(join(root, conversation));
    writeFileSync(pathOf(conversation), `${JSON.stringify({ text })}\n`);
  }
  const conversations = conversationsIn(
    {
      fileOf: async (_folder, conversation) => pathOf(conversation),
      filesOf: async (folder) => {
        asked.push(folder);
        return ["one", "two"].map((conversation) => ({ conversation, path: pathOf(conversation) }));
      },
    },
    { uselessWhenLong: [], isSubagent: () => false, entriesOf: (line, atMilliseconds) => [{ kind: "received", id: "1", atMilliseconds, text: String(line["text"]) }] },
  );
  assert.deepEqual([(await conversations.find("/bots/ant", "m", 0))?.conversation, await conversations.find("/bots/ant", "other", 0), asked], ["two", null, ["/bots/ant", "/bots/ant"]]);
  assert.deepEqual([await conversations.exists("/bots/ant", "one"), await conversations.exists("/bots/ant", "three")], [true, false]);
  assert.deepEqual((await conversations.read("/bots/ant", "one", null)).entries, [{ kind: "received", id: "1", atMilliseconds: 0, text: "first" }]);
});
