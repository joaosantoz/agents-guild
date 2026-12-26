import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { sentQueries } from "../server/adapters/sqlite/deliveries.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Conversations, Entry, Page } from "../server/core/ports/conversations.ts";
import { createConversation, type PageEntry } from "../server/core/team/conversation.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { goOnText, textToSend } from "../server/core/team/text.ts";
import { conversationRoute, sentStatesRoute } from "../server/http/conversation.ts";
import { writeInRoom } from "./room-messages.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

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
    positionOf: () => assert.fail(),
    exists: async (_folder, conversation) => files.has(conversation),
    readPage: async (...values) => {
      asked.push(values);
      return page;
    },
  };
  const read = createConversation({ sessions, queue, questionAnswers: team.questionAnswers, turnStops: team.turnStops, programs: new Map([["claude", { conversations }]]) });
  const claim = (mark: string, bot = 1) => queue.claim(bot, (line) => chooseDelivery(line, { session: bot, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, 1), 1) ?? assert.fail();
  return {
    folder, team, sessions, queue, store, rooms, asked, files, read, claim,
    path: join(folder, "team", "team.db"),
    showPage: (changes: Partial<Page>) => void (page = { ...last, ...changes }),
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

test("an answer to a question says that it came from the page only when the page sent these words just before", async (context) => {
  const { entries, team, path } = await place(context);
  const parts = [{ question: "Which color?", answer: "Red" }, { question: "Which size?", answer: null }];
  const at = 10_000_000;
  const { questionAnswers } = team;
  const from = async (given = parts) => (await entries({ kind: "answered", id: "q", atMilliseconds: at, parts: given })).map((entry) => entry.kind === "answered" && entry.from);
  assert.deepEqual(await entries({ kind: "answered", id: "q", atMilliseconds: at, parts }), [{ kind: "answered", id: "q", atMilliseconds: at, from: "terminal", parts }]);
  const save = (sentAtMilliseconds: number, bot = 1) => questionAnswers.save({ request: randomUUID(), bot, parts, sentAtMilliseconds });
  [at - 3_600_001, at + 1].forEach((sent) => save(sent));
  save(at - 10, 2);
  assert.deepEqual(await from(), ["terminal"]);
  save(at - 3_600_000);
  assert.ok(!JSON.stringify(rowsIn(path, "select * from question_answer")).includes("color"));
  assert.deepEqual([await from(), await from(parts.toReversed()), await from([{ question: "Which color?", answer: "Blue" }])], [["page"], ["page"], ["terminal"]]);
});

test("a turn that the page stopped says it, and an Esc in the terminal or a turn that ended well doesn't", async (context) => {
  const { team, entries } = await place(context);
  const at = 100_000;
  const end = async (atMilliseconds: number, how: "interrupted" | "complete" = "interrupted") => (await entries({ kind: "ended", id: "e", atMilliseconds, how, reason: null, isTemporary: false })).map((entry) => entry.kind === "ended" && entry.stoppedByUser);
  team.turnStops.save({ bot: 2, session: 2, askedAtMilliseconds: at });
  assert.deepEqual(await end(at), [undefined]);
  team.turnStops.save({ bot: 1, session: 1, askedAtMilliseconds: at });
  for (const [after, stop] of [[0, { card: null }], [30_000, { card: null }], [30_001, undefined], [-1, undefined]] as const) assert.deepEqual(await end(at + after), [stop]);
  assert.deepEqual(await end(at, "complete"), [undefined]);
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

test("a step says what it did from the folder of the bot, with its kind, and without its own fields or a secret", async (context) => {
  const { entries, sessions } = await place(context);
  const common = { kind: "step", atMilliseconds: 2, title: "Read" } as const;
  const path = `${sessions.bot(1)?.folder}/src/a.ts`;
  assert.deepEqual(await entries({ ...common, id: "a", doing: "reading", did: { kind: "read", path } }, { ...common, id: "b", doing: "command", did: { kind: "ran", command: `TOKEN=abc ${"é".repeat(400)}` } }), [
    { ...common, id: "a", title: "Read src/a.ts", doing: "reading" },
    { ...common, id: "b", title: `Ran TOKEN=••• ${"é".repeat(140)}`, doing: "command" },
  ]);
});

test("a long text is cut and says its size, and the answer stays below 1 MB", async (context) => {
  const { entries } = await place(context);
  const [reply] = await entries({ kind: "reply", id: "a", atMilliseconds: 1, text: "é".repeat(100_000) });
  assert.deepEqual(reply?.kind === "reply" && [reply.text.length, reply.cutFrom], [32 * 1024, 100_000]);
  const worst = await entries(...Array.from({ length: 40 }, (_item, index) => received("\u0001".repeat(40_000), `${index}`)));
  const size = JSON.stringify(worst).length;
  assert.ok(size > 500_000 && size < 1_000_000, `${size}`);
  assert.deepEqual(worst[0], { kind: "typed", id: "0", atMilliseconds: 1, text: "", cutFrom: 40_000 });
});

test("the last answer is whole when the bot sent more text than fits, and the oldest texts are cut", async (context) => {
  const { store, entries } = await place(context);
  Array.from({ length: 40 }, (_item, index) => store.saveMessage({ session: 1, to: ["bay"], text: `${index} ${"y".repeat(15_000)}` }, 10 + index));
  const part = await entries({ ...received("go"), atMilliseconds: 1 }, { kind: "reply", id: "a", atMilliseconds: 100, text: "The last answer." });
  assert.deepEqual([part.length, part.at(-1)], [42, { kind: "reply", id: "a", atMilliseconds: 100, text: "The last answer.", cutFrom: null, message: null }]);
  const sent = part.flatMap((entry) => (entry.kind === "sent" ? [entry.cutFrom === null] : []));
  assert.deepEqual([sent[0], sent.at(-1)], [false, true]);
  assert.ok(JSON.stringify(part).length < 1_000_000);
});

test("a position is only of its conversation, and never becomes a path", async (context) => {
  const { read, asked, sessions, folder } = await place(context);
  const first = await read(1, null, "back");
  assert.deepEqual(first, { ...last, failedCalls: [], older: "talk-ant/older@", newer: "talk-ant/newer@0" });
  await read(1, "talk-ant/older@", "back");
  await read(1, "talk-ant/newer@0", "on");
  assert.deepEqual(asked, [[`${folder}/ant`, "talk-ant", null, "back"], [`${folder}/ant`, "talk-ant", "older", "back"], [`${folder}/ant`, "talk-ant", "newer", "on"]]);
  asked.length = 0;
  sessions.saveConversation(1, "after-clear", 5);
  assert.deepEqual(await read(1, "talk-ant/older@", "back"), { entries: [], failedCalls: [], older: null, newer: null, hasNewer: false, startsAgain: true });
  assert.deepEqual(asked, []);
});

test("the position of an older conversation, of another bot or of a path starts the last conversation again", async (context) => {
  const { read, asked, files, sessions, folder } = await place(context);
  files.add("after-clear");
  sessions.saveConversation(1, "after-clear", 5);
  for (const position of ["talk-ant/older@", "talk-bay/older@5", "../talk-bay/older@", "after-clear/older", "older", ""]) {
    const part = await read(1, position, "back");
    assert.equal(typeof part !== "string" && part.startsAgain, true, position);
  }
  assert.deepEqual(asked, Array.from({ length: 6 }, () => [`${folder}/ant`, "after-clear", null, "back"]));
});

test("a bot that is off shows its last conversation, and one without a conversation shows an empty one", async (context) => {
  const { read, sessions, files, show } = await place(context);
  show(received("typed"));
  sessions.turnOff(1, null, 1);
  sessions.end(1, 1, null);
  const off = await read(1, null, "back");
  assert.equal(typeof off !== "string" && off.entries.length, 1);
  files.clear();
  assert.deepEqual(await read(1, null, "back"), { entries: [], failedCalls: [], older: null, newer: null, hasNewer: false, startsAgain: false });
});

test("the route refuses a wrong bot and two positions, and hides why a conversation can't be read", async () => {
  const asked: (readonly unknown[])[] = [];
  const answerOf = async (id: string, query: string, result: "notFound" | "agentNotConfigured" | Page | null = last) => {
    const { answer } = conversationRoute(async (...values) => {
      asked.push(values);
      if (!result) throw new Error("SECRET");
      return typeof result === "string" ? result : { ...result, entries: [], failedCalls: [] };
    }, async (...values) => {
      asked.push(values);
      return { ...last, entries: [], failedCalls: [], found: null };
    });
    const { status, body } = await answer({ parameters: { id }, query: new URLSearchParams(query), body: null });
    return [status, JSON.parse(JSON.stringify(body)).error?.code];
  };
  assert.deepEqual([await answerOf("0", ""), await answerOf("x", ""), await answerOf("1", "before=a&after=b")], [[404, "bot_not_found"], [404, "bot_not_found"], [400, "two_positions"]]);
  assert.deepEqual(asked, []);
  assert.deepEqual([await answerOf("1", ""), await answerOf("1", "before=a%2Fb"), await answerOf("1", "after=c")], [[200, undefined], [200, undefined], [200, undefined]]);
  assert.deepEqual(asked, [[1, null, "back"], [1, "a/b", "back"], [1, "c", "on"]]);
  asked.length = 0;
  for (const query of ["around=1&sent=2", "before=a&around=1&what=message", "after=a&sent=1", "sent=1&sent=2"]) assert.deepEqual(await answerOf("1", query), [400, "two_positions"], query);
  for (const query of ["around=1", "around=1&what=other", "around=x&what=message", "around=0&what=answer", "sent=", "sent=-1"]) assert.deepEqual(await answerOf("1", query), [400, "wrong_place"], query);
  assert.deepEqual(asked, []);
  assert.deepEqual([await answerOf("1", "around=4&what=answer"), await answerOf("1", "sent=5")], [[200, undefined], [200, undefined]]);
  assert.deepEqual(asked, [[1, { delivery: 4, what: "answer" }], [1, { message: 5 }]]);
  assert.deepEqual([await answerOf("1", "", "notFound"), await answerOf("1", "", "agentNotConfigured"), await answerOf("1", "", null)], [[404, "bot_not_found"], [409, "agent_not_configured"], [503, "conversation_unreadable"]]);
});

const step = (atMilliseconds: number): Entry => ({ kind: "step", id: `step ${atMilliseconds}`, atMilliseconds, title: "Bash" });
const reply = (atMilliseconds: number): Entry => ({ kind: "reply", id: `reply ${atMilliseconds}`, atMilliseconds, text: "ok" });

async function writer(context: TestContext) {
  const world = await place(context);
  const { store, read, showPage } = world;
  const ids = async (position: string | null, direction: "back" | "on", page: Partial<Page>) => {
    showPage(page);
    const part = await read(1, position, direction);
    return typeof part === "string" ? assert.fail(part) : { ids: part.entries.map(({ id }) => id), older: part.older, newer: part.newer };
  };
  const send = (text: string, at: number, to: readonly string[] = ["bay"], session = 1) => void assert.equal(store.saveMessage({ session, to, text }, at).kind, "saved");
  return { ...world, ids, send };
}

test("what a bot sent is at its time, with each receiver and the state of its delivery", async (context) => {
  const { store, sessions, folder, queue, claim, entries, send, rooms, path } = await writer(context);
  ["cedar", "dale"].forEach((name, index) => {
    mkdirSync(join(folder, name));
    store.createBot({ project: 1, name, agent: "claude", folder: join(folder, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 3, `talk-${name}`, 1);
  });
  send("to three", 5, ["dale", "bay", "cedar"]);
  claim("m", 2);
  claim("n", 3);
  send("from another bot", 5, ["ant"], 2);
  queue.saveUserMessage({ project: 1, to: [2], text: "from the user" }, 5);
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 5);
  assert.equal(rooms.writeAsBot({ session: 1, room: "plans", text: "in a room", after: null }, 5).kind, "saved");
  writeIn(path, "update delivery set state = 'failed', reason = 'the bot was removed', reason_detail = 'today', ended_ms = 6 where id = 3; update delivery set state = 'cancelled', ended_ms = 6 where id = 1");
  const shown = await entries(step(2), reply(9));
  assert.deepEqual(shown.map(({ id }) => id), ["step 2", "sent/1", "reply 9"]);
  assert.deepEqual(shown[1], {
    kind: "sent", id: "sent/1", atMilliseconds: 5, text: "to three", cutFrom: null, message: 1,
    to: [{ bot: 4, name: "dale", delivery: 1, state: "cancelled", reason: null }, { bot: 2, name: "bay", delivery: 2, state: "sending", reason: null }, { bot: 3, name: "cedar", delivery: 3, state: "failed", reason: "the bot was removed: today" }],
  });
});

test("the states of what a bot sent come by the numbers, without what another bot or the user wrote, a room and an answer", async (context) => {
  const { store, queue, rooms, send, path } = await writer(context);
  send("mine", 5);
  assert.equal(store.saveMessage({ session: 2, to: ["ant"], text: "of another bot" }, 5).kind, "saved");
  queue.saveUserMessage({ project: 1, to: [2], text: "of the user" }, 5);
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 5);
  assert.equal(rooms.writeAsBot({ session: 1, room: "plans", text: "in a room", after: null }, 5).kind, "saved");
  writeIn(path, "insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'an answer', 7)");
  const { answer } = sentStatesRoute(queue.sentStates);
  const ask = async (id: string, messages: string) => answer({ parameters: { id }, query: new URLSearchParams({ messages }), body: null });
  assert.deepEqual(await ask("1", "1,2,3,4,5,99"), { status: 200, body: { sent: [{ message: 1, to: [{ bot: 2, name: "bay", delivery: 1, state: "waiting", reason: null }] }] } });
  const statuses = [await ask("x", "1"), await ask("1", ""), await ask("1", "1,b"), await ask("1", Array(51).fill(1).join()), await ask("1", Array(50).fill(1).join())].map(({ status }) => status);
  assert.deepEqual(statuses, [404, 400, 400, 400, 200]);
});

test("a long text with HTML that a bot sent goes to the page as it was written, and one over the limit is cut", async (context) => {
  const { entries, send } = await writer(context);
  const text = "<script>alert(1)</script>\n".repeat(800);
  send(text, 5);
  send("é".repeat(70_000), 6);
  const shown = (await entries(step(2))).flatMap((entry) => (entry.kind === "sent" ? [[entry.text.length, entry.cutFrom, entry.text === text]] : []));
  assert.deepEqual(shown, [[text.length, null, true], [32 * 1024, 70_000, false]]);
});

test("a message that was sent again shows its last delivery, and an answer of the bot isn't something that it sent", async (context) => {
  const { entries, send, path } = await writer(context);
  send("hello", 5);
  writeIn(path, "update delivery set state = 'cancelled', ended_ms = 6; insert into delivery (message, project, bot) values (1, 1, 2); insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'an answer', 7)");
  const shown = await entries(step(2), reply(9));
  assert.deepEqual(shown.map((entry) => entry.kind === "sent" && entry.to), [false, [{ bot: 2, name: "bay", delivery: 2, state: "waiting", reason: null }], false]);
});

test("each message that was sent is in one part only, read back or forward", async (context) => {
  const { ids, send } = await writer(context);
  [1, 10, 19, 20, 30].forEach((at) => send(`at ${at}`, at));
  const first = await ids(null, "back", { entries: [step(20), reply(25)], older: "o1", newer: "n1" });
  assert.deepEqual(first, { ids: ["step 20", "sent/4", "reply 25", "sent/5"], older: "talk-ant/o1@20", newer: "talk-ant/n1@5" });
  const empty = await ids(first.older, "back", { entries: [], older: "o2" });
  assert.deepEqual([empty.ids, empty.older], [[], "talk-ant/o2@20"]);
  const second = await ids(empty.older, "back", { entries: [step(5), reply(15)], older: null });
  assert.deepEqual([second.ids, second.older], [["step 5", "sent/2", "reply 15", "sent/3"], null]);

  assert.deepEqual((await ids(first.newer, "on", { entries: [] })).ids, []);
  [40, 50, 60].forEach((at) => send(`at ${at}`, at));
  const next = await ids(first.newer, "on", { entries: [step(35), reply(50)], newer: "n2", hasNewer: true });
  assert.deepEqual(next, { ids: ["step 35", "sent/6", "reply 50"], older: "talk-ant/older@35", newer: "talk-ant/n2@6" });
  const nothing = await ids(next.newer, "on", { entries: [step(50)], newer: "n3", hasNewer: true });
  assert.deepEqual([nothing.ids, nothing.newer], [["step 50"], "talk-ant/n3@6"]);
  const end = await ids(nothing.newer, "on", { entries: [reply(55)], newer: "n4" });
  assert.deepEqual([end.ids, end.newer], [["sent/7", "reply 55", "sent/8"], "talk-ant/n4@8"]);
});

test("a file that starts again brings what was sent since its first entry", async (context) => {
  const { ids, send } = await writer(context);
  [10, 30].forEach((at) => send(`at ${at}`, at));
  assert.deepEqual((await ids("talk-ant/gone@2", "on", { entries: [step(20)], startsAgain: true })).ids, ["step 20", "sent/2"]);
});

test("what a bot sent while it was in another conversation isn't shown, and what it sent before an import is", async (context) => {
  const { ids, send, path, files } = await writer(context);
  files.add("other");
  writeIn(path, `update session set opened_ms = 60, conversation_ms = 60 where bot = 1;
    insert into session (bot, opened_ms, ended_ms, conversation) values (1, 10, 10, null), (1, 20, 30, 'talk-ant'), (1, 40, 50, 'other'), (1, 52, 58, null)`);
  [10, 25, 30, 45, 55, 65].forEach((at) => send(`at ${at}`, at));
  const all = { entries: [step(1), reply(70)] };
  assert.deepEqual((await ids(null, "back", all)).ids, ["step 1", "sent/1", "sent/4", "reply 70"], "the last session with a conversation is the other one");
  writeIn(path, "insert into session (bot, opened_ms, ended_ms, conversation) values (1, 80, 90, 'talk-ant')");
  assert.deepEqual((await ids(null, "back", all)).ids, ["step 1", "sent/1", "sent/2", "sent/3", "sent/6", "reply 70"]);
  assert.deepEqual((await ids("talk-ant/n@1", "on", all)).ids, ["step 1", "sent/2", "sent/3", "sent/6", "reply 70"]);
});

test("the messages of a bot are found by an index, in a stretch of time and after a message", async (context) => {
  const { path } = await place(context);
  const plan = (sql: string) => rowsIn(path, `explain query plan ${sql}`).map((row) => String((row as readonly unknown[]).at(-1))).join();
  assert.match(plan(sentQueries.sinceTime), /message_of_bot \(author_bot=\? AND created_ms>\? AND created_ms<\?\)/);
  assert.match(plan(sentQueries.afterMessage), /PRIMARY KEY \(rowid>\?\)/);
});
