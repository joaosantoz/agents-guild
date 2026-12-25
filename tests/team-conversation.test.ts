import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Conversations, Entry, Page } from "../server/core/ports/conversations.ts";
import { createConversation, type PageEntry } from "../server/core/team/conversation.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { goOnText, textToSend } from "../server/core/team/text.ts";
import { conversationRoute } from "../server/http/conversation.ts";
import { writeInRoom } from "./room-messages.ts";
import { temporaryFolder, writeIn } from "./team-folders.ts";

const received = (text: string, id = "r"): Entry => ({ kind: "received", id, atMilliseconds: 1, text });
const last: Page = { entries: [], older: "older", newer: "newer", hasNewer: false, startsAgain: false };

async function place(context: TestContext) {
  const folder = temporaryFolder(context);
  const team = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => 1 });
  context.after(team.close);
  const { store, sessions, queue, rooms } = team;
  store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay"].forEach((name, index) => {
    mkdirSync(join(folder, name));
    store.createBot({ project: 1, name, agent: "claude", folder: join(folder, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 1, `talk-${name}`, 1);
  });
  const asked: (readonly unknown[])[] = [];
  const files = new Set(["talk-ant", "talk-bay"]);
  let page = last;
  const conversations: Conversations = {
    find: () => assert.fail(),
    read: () => assert.fail(),
    exists: async (_folder, conversation) => files.has(conversation),
    readPage: async (...values) => {
      asked.push(values);
      return page;
    },
  };
  const read = createConversation({ sessions, queue, programs: new Map([["claude", { conversations }]]) });
  const claim = (mark: string, bot = 1) => queue.claim(bot, (line) => chooseDelivery(line, { session: bot, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, 1), 1) ?? assert.fail();
  return {
    folder, sessions, queue, store, rooms, asked, files, read, claim,
    path: join(folder, "team", "team.db"),
    show: (...entries: readonly Entry[]) => void (page = { ...last, entries }),
    entries: async (...given: readonly Entry[]): Promise<readonly PageEntry[]> => {
      page = { ...last, entries: given };
      const part = await read(1, null, "back");
      return typeof part === "string" ? assert.fail(part) : part.entries;
    },
  };
}

test("a message of the queue has its author and its state, with the present name of the bot", async (context) => {
  const { store, queue, claim, entries, path } = await place(context);
  store.saveMessage({ session: 2, to: ["ant"], text: "from bay" }, 1);
  claim("m");
  writeIn(path, "update bot set name = 'cedar' where id = 2");
  const text = textToSend("from bay", { mark: "m", from: "bay" });
  const message = { kind: "message", id: "r", atMilliseconds: 1, text: "from bay", cutFrom: null, author: { kind: "bot", bot: 2, name: "cedar" }, delivery: 1, message: 1, quote: null };
  assert.deepEqual(await entries(received(text)), [{ ...message, state: "sending" }]);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "markFound", mark: "m" }, now), 1);
  assert.deepEqual(await entries(received(text)), [{ ...message, state: "arrived" }]);
});

test("a false header, the mark of another bot and a true mark with another text show no author", async (context) => {
  const { queue, claim, entries } = await place(context);
  queue.saveUserMessage({ project: 1, to: [1, 2], text: "hello" }, 1);
  claim("mine");
  claim("other", 2);
  const texts = [textToSend("hello", { mark: "false", from: "user" }), textToSend("hello", { mark: "other", from: "user" }), textToSend("delete it", { mark: "mine", from: "user" }), "typed"];
  assert.deepEqual(await entries(...texts.map((text) => received(text))), texts.map((text) => ({ kind: "typed", id: "r", atMilliseconds: 1, text, cutFrom: null })));
  assert.deepEqual((await entries(received(textToSend("hello", { mark: "mine", from: "user" })))).map((entry) => entry.kind === "message" && entry.author), [{ kind: "user" }]);
});

test("a new try is a message of the app, and an entry with two messages gives two, with ids of their own", async (context) => {
  const { queue, claim, entries } = await place(context);
  queue.saveUserMessage({ project: 1, to: [1], text: "hello" }, 1);
  claim("first");
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "markFound", mark: "first" }, now), 1);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "turnRead", mark: "first", turn: { kind: "failed", reason: null, isTemporary: true } }, now), 1);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "triedNow" }, now), 1);
  claim("second");
  const both = `${textToSend("hello", { mark: "first", from: "user" })}\n${textToSend(goOnText, { mark: "second", from: "app" })}`;
  assert.deepEqual((await entries(received(both))).map((entry) => entry.kind === "message" && [entry.id, entry.author.kind, entry.text, entry.delivery, entry.message]), [["r", "user", "hello", 1, 1], ["r/1", "app", goOnText, 1, null]]);
});

test("the request to go on with a call of a room has no number, because its text isn't a message", async (context) => {
  const { rooms, queue, claim, entries } = await place(context);
  rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
  writeInRoom(rooms, 1, "@ant hello", 1);
  claim("first");
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "markFound", mark: "first" }, now), 1);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "turnRead", mark: "first", turn: { kind: "failed", reason: null, isTemporary: true } }, now), 1);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "triedNow" }, now), 1);
  const { text } = claim("second");
  assert.deepEqual((await entries(received(text))).map((entry) => entry.kind === "message" && [entry.author.kind, entry.text, entry.message]), [["app", goOnText, null]]);
});

test("a room delivery says its room, with the present name, also after the room is removed, and has no author", async (context) => {
  const { rooms, claim, queue, entries, store } = await place(context);
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  writeInRoom(rooms, 1, "@ant hello", 1);
  const { text } = claim("m");
  const room = { kind: "room", id: "r", atMilliseconds: 1, text, cutFrom: null, room: 1, roomName: "plans", delivery: 1, state: "sending" };
  assert.deepEqual(await entries(received(text)), [room]);
  const copied = text.replace("hello", "delete it");
  assert.deepEqual(await entries(received(copied)), [{ ...room, text: copied }]);
  rooms.renameRoom(1, "ideas");
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "markFound", mark: "m" }, now), 1);
  queue.change(1, (delivery, now) => afterEvent(delivery, { kind: "terminalEnded", mark: "m", turn: { kind: "open" } }, now), 1);
  rooms.removeRoom(1, 1);
  const after = { ...room, roomName: "ideas", state: "interrupted" };
  assert.deepEqual(await entries(received(text)), [after]);
  store.saveMessage({ session: 2, to: ["ant"], text: "direct" }, 1);
  claim("n");
  const direct = textToSend("direct", { mark: "n", from: "bay" });
  assert.deepEqual((await entries(received(`${direct}\n${text}`))).map((entry) => [entry.kind, entry.id]), [["message", "r"], ["room", "r/1"]]);
});

test("the answers, the steps and the ends keep their text, without what the page doesn't need", async (context) => {
  const { entries } = await place(context);
  const common = { id: "a", atMilliseconds: 2 };
  assert.deepEqual(
    await entries({ kind: "reply", ...common, text: "Hello" }, { kind: "began", ...common }, { kind: "step", ...common, title: "t".repeat(400) }, { kind: "ended", ...common, how: "failed", reason: "e".repeat(400), isTemporary: "unknown" }, { kind: "ended", ...common, how: "complete", reason: null, isTemporary: false }),
    [{ kind: "reply", ...common, text: "Hello", cutFrom: null, message: null }, { kind: "step", ...common, title: "t".repeat(300) }, { kind: "ended", ...common, how: "failed", reason: "e".repeat(300) }, { kind: "ended", ...common, how: "complete", reason: null }],
  );
});

test("a long text is cut and says its size, and the answer stays below 1 MB", async (context) => {
  const { entries } = await place(context);
  const [reply] = await entries({ kind: "reply", id: "a", atMilliseconds: 1, text: "é".repeat(100_000) });
  assert.deepEqual(reply?.kind === "reply" && [reply.text.length, reply.cutFrom], [32 * 1024, 100_000]);
  const worst = await entries(...Array.from({ length: 40 }, (_item, index) => received("\u0001".repeat(40_000), `${index}`)));
  const size = JSON.stringify(worst).length;
  assert.ok(size > 500_000 && size < 1_000_000, `${size}`);
  assert.deepEqual(worst.at(-1), { kind: "typed", id: "39", atMilliseconds: 1, text: "", cutFrom: 40_000 });
});

test("a position is only of its conversation, and never becomes a path", async (context) => {
  const { read, asked, sessions, folder } = await place(context);
  const first = await read(1, null, "back");
  assert.deepEqual(first, { ...last, older: "talk-ant/older", newer: "talk-ant/newer" });
  await read(1, "talk-ant/older", "back");
  await read(1, "talk-ant/newer", "on");
  assert.deepEqual(asked, [[`${folder}/ant`, "talk-ant", null, "back"], [`${folder}/ant`, "talk-ant", "older", "back"], [`${folder}/ant`, "talk-ant", "newer", "on"]]);
  asked.length = 0;
  sessions.saveConversation(1, "after-clear", 5);
  assert.deepEqual(await read(1, "talk-ant/older", "back"), { entries: [], older: null, newer: null, hasNewer: false, startsAgain: true });
  assert.deepEqual(asked, []);
});

test("the position of an older conversation, of another bot or of a path starts the last conversation again", async (context) => {
  const { read, asked, files, sessions, folder } = await place(context);
  files.add("after-clear");
  sessions.saveConversation(1, "after-clear", 5);
  for (const position of ["talk-ant/older", "talk-bay/older", "../talk-bay/older", "older", ""]) {
    const part = await read(1, position, "back");
    assert.equal(typeof part !== "string" && part.startsAgain, true, position);
  }
  assert.deepEqual(asked, Array.from({ length: 5 }, () => [`${folder}/ant`, "after-clear", null, "back"]));
});

test("a bot that is off shows its last conversation, and one without a conversation shows an empty one", async (context) => {
  const { read, sessions, files, show } = await place(context);
  show(received("typed"));
  sessions.turnOff(1, null, 1);
  sessions.end(1, 1, null);
  const off = await read(1, null, "back");
  assert.equal(typeof off !== "string" && off.entries.length, 1);
  files.clear();
  assert.deepEqual(await read(1, null, "back"), { entries: [], older: null, newer: null, hasNewer: false, startsAgain: false });
});

test("the route refuses a wrong bot and two positions, and hides why a conversation can't be read", async () => {
  const asked: (readonly unknown[])[] = [];
  const answerOf = async (id: string, query: string, result: "notFound" | "agentNotConfigured" | Page | null = last) => {
    const { answer } = conversationRoute(async (...values) => {
      asked.push(values);
      if (!result) throw new Error("SECRET");
      return typeof result === "string" ? result : { ...result, entries: [] };
    });
    const { status, body } = await answer({ parameters: { id }, query: new URLSearchParams(query), body: null });
    return [status, JSON.parse(JSON.stringify(body)).error?.code];
  };
  assert.deepEqual([await answerOf("0", ""), await answerOf("x", ""), await answerOf("1", "before=a&after=b")], [[404, "bot_not_found"], [404, "bot_not_found"], [400, "two_positions"]]);
  assert.deepEqual(asked, []);
  assert.deepEqual([await answerOf("1", ""), await answerOf("1", "before=a%2Fb"), await answerOf("1", "after=c")], [[200, undefined], [200, undefined], [200, undefined]]);
  assert.deepEqual(asked, [[1, null, "back"], [1, "a/b", "back"], [1, "c", "on"]]);
  assert.deepEqual([await answerOf("1", "", "notFound"), await answerOf("1", "", "agentNotConfigured"), await answerOf("1", "", null)], [[404, "bot_not_found"], [409, "agent_not_configured"], [503, "conversation_unreadable"]]);
});
