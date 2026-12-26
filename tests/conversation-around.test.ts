import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Conversations } from "../server/core/ports/conversations.ts";
import type { Target } from "../server/core/ports/deliveries.ts";
import { type ConversationPart, createConversation, type PageEntry } from "../server/core/team/conversation.ts";
import { createConversationAround, type PartAround } from "../server/core/team/conversation-around.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { textToSend } from "../server/core/team/text.ts";
import { claude, claudeLine, devin, droid, filesOf, header, type Line, short, since, time, world as kindWorld } from "./conversation-kinds.ts";
import { openDevin } from "./fakes/devin-database.ts";
import { writeIn } from "./team-folders.ts";

const partOf = <Part extends ConversationPart>(part: Part | string): Part => (typeof part === "string" ? assert.fail(part) : part);
const nameOf = (entry: PageEntry) => `${entry.kind} ${"text" in entry ? entry.text.slice(0, 20) : ""}`.trim();
const foundName = ({ entries, found }: PartAround) => entries.filter(({ id }) => id === found).map(nameOf).join();

async function world(context: TestContext) {
  const own = filesOf(context, claude);
  const data = join(own.home, "data");
  [data, join(own.home, "bay")].forEach((folder) => mkdirSync(folder));
  const team = await openTeam({ rules: deliveryRules, folder: join(data, "team"), now: () => 1 });
  context.after(team.close);
  const { store, sessions, queue } = team;
  store.createProject({ name: "one", cardPrefix: "ONE" });
  [["ant", own.folder], ["bay", join(own.home, "bay")]].forEach(([name = "", folder = ""]) => store.createBot({ project: 1, name, agent: "claude", folder, description: "", reusesFolder: false }, 1));
  sessions.begin(1, "one", 1);
  sessions.begin(2, "two", 1);
  const path = own.pathOf("one");
  writeFileSync(path, "");
  const sql = (text: string) => writeIn(join(data, "team", "team.db"), text);
  const sought: string[] = [];
  const conversations: Conversations = {
    ...own.conversations,
    positionOf: (folder, conversation, place) => {
      sought.push("mark" in place ? "mark" : "time");
      return own.conversations.positionOf(folder, conversation, place);
    },
  };
  const options = { sessions, queue, questionAnswers: team.questionAnswers, turnStops: team.turnStops, programs: new Map([["claude", { conversations }]]) };
  const read = createConversation(options);
  const readAround = createConversationAround(options);
  let second = 0;
  const put = (line: Line, at: number | null) => appendFileSync(path, `${JSON.stringify({ ...line, uuid: `u${statSync(path).size}`, timestamp: at === null ? undefined : time(at) })}\n`);
  const add = (...lines: readonly Line[]) => lines.forEach((line) => put(line, (second += 1)));
  // It arrives at the time of its line, or at another one that the test gives.
  const arrive = (text: string, mark: string, at?: number) => {
    queue.saveUserMessage({ project: 1, to: [1], text }, 1);
    const { delivery } = queue.claim(1, (line) => chooseDelivery(line, { session: 1, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, 1), 1) ?? assert.fail();
    queue.change(delivery.id, (of, now) => afterEvent(of, { kind: "markFound", mark }, now), 1);
    add(claude.received(textToSend(text, { mark, from: "user" })));
    const arrived = since + (at ?? second) * 1000;
    sql(`update mark set arrived_ms = ${arrived}, sending_ms = ${arrived} where text = '${mark}'; update delivery set arrived_ms = ${arrived}, sending_ms = ${arrived} where id = ${delivery.id}`);
    return delivery.id;
  };
  const answer = (delivery: number, text: string, ...after: readonly Line[]) => {
    add(...claude.reply(text), ...after);
    const at = since + second * 1000 + 100;
    sql(`insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, '${text}', ${at}); update delivery set state = 'finished', ended_ms = ${at}, answer = (select max(id) from message) where id = ${delivery}`);
  };
  const send = (text: string) => {
    assert.equal(store.saveMessage({ session: 1, to: ["bay"], text }, since + second * 1000 + 500).kind, "saved");
    return queue.lastMessage();
  };
  const fill = (name: string, count: number, size = 2000) => Array.from({ length: count }, (_item, index) => add(claude.received(`${name} q${index}`), claude.toolResult("t".repeat(size)), ...claude.reply(`${name} a${index} ${"z".repeat(size)}`)));
  const around = async (target: Target) => partOf(await readAround(1, target));
  const all = async (): Promise<readonly PageEntry[]> => {
    let part = partOf(await read(1, null, "back"));
    let entries = part.entries;
    while (part.older) {
      part = partOf(await read(1, part.older, "back"));
      entries = [...part.entries, ...entries];
    }
    return entries;
  };
  const allFrom = async (start: PartAround) => {
    let { entries } = start as ConversationPart;
    let older = start.older;
    while (older) {
      const part = partOf(await read(1, older, "back"));
      assert.equal(part.startsAgain, false);
      entries = [...part.entries, ...entries];
      older = part.older;
    }
    let next: ConversationPart = start;
    while (next.hasNewer) {
      next = partOf(await read(1, next.newer, "on"));
      assert.equal(next.startsAgain, false);
      entries = [...entries, ...next.entries];
    }
    return entries;
  };
  return { ...own, conversations: conversations as { -readonly [Name in keyof Conversations]: Conversations[Name] }, path, sql, sought, read, readAround, put, add, arrive, answer, send, fill, around, all, allFrom, step: (seconds: number) => void (second += seconds) };
}

test("the first, a middle and the last message open at their place, and reading on both sides gives each entry once", async (context) => {
  const { arrive, answer, send, fill, around, all, allFrom, sought } = await world(context);
  const first = arrive("the first", "m1");
  answer(first, "answer one");
  fill("x", 60);
  const sent = send("to bay one");
  fill("y", 30);
  const apart = arrive("the apart", "m4");
  answer(apart, "answer three");
  fill("v", 30);
  send("to bay two");
  const middle = arrive("the middle", "m2");
  answer(middle, "answer two");
  const near = send("to bay three");
  fill("w", 60);
  const last = arrive("the last", "m3");
  const whole = await all();
  assert.ok(whole.length > 400);
  const cases: readonly (readonly [Target, string])[] = [
    [{ delivery: first, what: "message" }, "message the first"], [{ delivery: first, what: "answer" }, "reply answer one"], [{ delivery: middle, what: "message" }, "message the middle"],
    [{ delivery: middle, what: "answer" }, "reply answer two"], [{ delivery: apart, what: "message" }, "message the apart"], [{ delivery: last, what: "message" }, "message the last"], [{ message: sent }, "sent to bay one"], [{ message: near }, "sent to bay three"],
  ];
  for (const [target, name] of cases) {
    const part = await around(target);
    assert.equal(foundName(part), name);
    assert.ok(part.entries.length < whole.length / 2);
    assert.deepEqual((await allFrom(part)).map(({ id }) => id), whole.map(({ id }) => id), name);
  }
  assert.ok(!sought.includes("mark"));
  assert.deepEqual([(await around({ delivery: first, what: "message" })).older, (await around({ delivery: last, what: "message" })).hasNewer], [null, false]);
});

test("an answer at the end of a long turn opens at the answer, also one longer than a side", async (context) => {
  const { arrive, answer, add, fill, around, sought } = await world(context);
  const long = arrive("work", "m1");
  for (let count = 0; count < 100; count += 1) add(claudeLine("assistant", { content: [{ type: "text", text: `step ${count} ${"s".repeat(3000)}` }], stop_reason: "tool_use" }));
  answer(long, `end ${"e".repeat(80_000)}`, claudeLine("assistant", { content: [{ type: "tool_use", name: "Bash", input: { description: "after the answer" } }], stop_reason: "tool_use" }));
  fill("after", 60);
  assert.match(foundName(await around({ delivery: long, what: "answer" })), /^reply end e/);
  assert.deepEqual(sought, ["time"]);
});

test("an answer that the database doesn't have with the same words is the last text of its turn, or the message when the end is far", async (context) => {
  const { arrive, answer, add, fill, around, sql } = await world(context);
  const brief = arrive("short", "m1");
  answer(brief, "the answer");
  fill("x", 60);
  const long = arrive("long", "m2");
  for (let count = 0; count < 60; count += 1) add(claudeLine("assistant", { content: [{ type: "text", text: `step ${count} ${"s".repeat(3000)}` }], stop_reason: "tool_use" }));
  fill("y", 60);
  sql(`update delivery set answer = null`);
  assert.deepEqual([foundName(await around({ delivery: brief, what: "answer" })), foundName(await around({ delivery: long, what: "answer" }))], ["reply the answer", "message long"]);
});

test("lines out of order, one of 5 MB without a time and a wrong clock don't hide the message", async (context) => {
  const { arrive, answer, fill, put, around, sought, step } = await world(context);
  fill("x", 60);
  put(claude.toolResult("early"), 1);
  put({ type: "other", content: "b".repeat(5 * 1024 * 1024) }, null);
  const near = arrive("near", "m1");
  put(claude.toolResult("late"), 150);
  answer(near, "done");
  fill("y", 60);
  assert.equal(foundName(await around({ delivery: near, what: "message" })), "message near");
  assert.deepEqual(sought, ["time"]);
  step(1000);
  const wrong = arrive("wrong clock", "m2", 1);
  fill("z", 60);
  assert.equal(foundName(await around({ delivery: wrong, what: "message" })), "message wrong clock");
  assert.deepEqual(sought.slice(1), ["time", "mark"]);
});

test("what isn't in this conversation is not found, and comes with the last part", async (context) => {
  const { arrive, fill, around, read, send, path, sql, readAround } = await world(context);
  const old = arrive("before the clear", "m1");
  const sent = send("sent before the clear");
  writeFileSync(path, "");
  fill("new", 60);
  const last = await read(1, null, "back");
  for (const target of [{ delivery: old, what: "message" }, { delivery: old, what: "answer" }, { message: sent }, { delivery: 99, what: "message" }, { message: 99 }, { message: 1 }] as const) {
    assert.deepEqual(await around(target), { ...partOf(last), found: null }, JSON.stringify(target));
  }
  sql("insert into message (project, author, text, created_ms) values (1, 'user', 'waits', 1); insert into delivery (message, project, bot) values ((select max(id) from message), 1, 1)");
  assert.equal((await around({ delivery: 3, what: "message" })).found, null);
  assert.equal(partOf(await readAround(2, { delivery: old, what: "message" })).found, null);
  assert.equal(await readAround(9, { message: 1 }), "notFound");
});

test("a file that grows during the reading loses nothing, and one that was replaced or can't be read says so", async (context) => {
  const { arrive, fill, around, all, allFrom, path, add, readAround, conversations } = await world(context);
  fill("x", 60);
  const id = arrive("here", "m1");
  fill("y", 60);
  const reading = around({ delivery: id, what: "message" });
  add(...claude.reply("grew"));
  const part = await reading;
  add(...claude.reply("and grew"));
  assert.deepEqual((await allFrom(part)).map(({ id: of }) => of), (await all()).map(({ id: of }) => of));
  const { readPage } = conversations;
  let isReplaced = false;
  conversations.readPage = async (...values) => {
    if (!isReplaced) writeFileSync(path, ["another file", textToSend("here", { mark: "m1", from: "user" })].map((text) => `${JSON.stringify({ ...claude.received(text), uuid: text })}\n`).join(""));
    isReplaced = true;
    return readPage(...values);
  };
  const replaced = await around({ delivery: id, what: "message" });
  assert.deepEqual([foundName(replaced), replaced.entries.map(nameOf)], ["message here", ["typed another file", "message here"]]);
  chmodSync(path, 0);
  await assert.rejects(readAround(1, { delivery: id, what: "message" }), { code: "EACCES" });
});

test("the place of a time comes from a few small reads of a large file, and its lines aren't all read", async (context) => {
  const { fill, path, conversations, folder } = await world(context);
  fill("x", 1500, 6000);
  const { size } = statSync(path);
  let bytes = 0;
  const { open } = files;
  const { mock } = context.mock.method(files, "open", async (...values: Parameters<typeof open>) => {
    const file = await open(...values);
    const { read } = file;
    file.read = (async (...given: Parameters<typeof read>) => {
      const result = await read.apply(file, given);
      bytes += result.bytesRead;
      return result;
    }) as typeof read;
    return file;
  });
  syncBuiltinESMExports();
  context.after(() => {
    mock.restore();
    syncBuiltinESMExports();
  });
  const position = await conversations.positionOf(folder, "one", { atMilliseconds: since + 1999 * 1000 });
  assert.ok(size > 16_000_000 && bytes < 1_500_000, `${bytes} of ${size}`);
  const { entries } = await conversations.readPage(folder, "one", position, "on");
  assert.equal(entries[0]?.atMilliseconds, since + 1999 * 1000);
});

[claude, droid, devin].forEach((kind) => {
  test(`${kind.name}: the position of a mark is before its message, and a mark that isn't there has none`, async (context) => {
    const { write, conversations, folder } = kindWorld(context, kind);
    write("one", [kind.received(header("first")), ...kind.reply("a"), kind.received(header("second")), ...kind.reply(header("third"))]);
    const at = async (mark: string) => {
      const position = await conversations.positionOf(folder, "one", { mark });
      return position && short((await conversations.readPage(folder, "one", position, "on")).entries)[0];
    };
    assert.deepEqual([await at("first"), await at("second"), await at("third"), await at("none")], [`received ${header("first")}`, `received ${header("second")}`, null, null]);
    const { older, entries } = await conversations.readPage(folder, "one", await conversations.positionOf(folder, "one", { mark: "first" }), "back");
    assert.deepEqual([older, entries], [null, []]);
  });
});

test("Devin: the position of a time is before the first message from it on", async (context) => {
  const { home, write, conversations, folder } = kindWorld(context, devin);
  write("one", ["a", "b", "c"].map((text) => devin.received(text)));
  const { database } = openDevin(home);
  database.exec(`update message_nodes set created_at = ${since / 1000} + node_id * 10`);
  database.close();
  const from = async (second: number) => {
    const position = await conversations.positionOf(folder, "one", { atMilliseconds: since + second * 1000 });
    return short((await conversations.readPage(folder, "one", position, "on")).entries);
  };
  assert.deepEqual([await from(1), await from(20), await from(21), await from(99)], [["received a", "received b", "received c"], ["received b", "received c"], ["received c"], []]);
});
