import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { RoomPlace, SavedRoomLine } from "../server/core/ports/rooms-page.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { announcedRooms, createRoomsPage, mostLines } from "../server/core/team/rooms-page.ts";
import { type RoomClock, turnMilliseconds, turnsIn } from "../server/core/team/room-turns.ts";
import { writeInRoom } from "./room-messages.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const notCounting: RoomClock = { countingSinceMilliseconds: null, isPaused: false, isConnected: true, workOf: () => null };

async function page(context: TestContext) {
  const place = temporaryFolder(context);
  const { inbox, store, sessions, queue, rooms, roomsPage, roomTurns, close } = await openTeam({ rules: deliveryRules, folder: join(place, "team"), now: () => 1 });
  context.after(close);
  store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay"].forEach((name, index) => {
    mkdirSync(join(place, name));
    store.createBot({ project: 1, name, agent: "droid", folder: join(place, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  rooms.createRoom({ project: 1, name: "plans", members: [2, 1] }, 1);
  const path = join(place, "team", "team.db");
  let now = 1;
  const shown = createRoomsPage(rooms, { ...roomsPage, ...roomTurns }, () => notCounting, () => now);
  const change = (delivery: number, event: DeliveryEvent) => queue.change(delivery, (saved, time) => afterEvent(saved, event, time), (now += 1));
  return {
    inbox, queue, place, store, sessions, rooms, roomsPage, roomTurns, shown, change,
    write: (text: string) => writeInRoom(rooms, 1, text, (now += 1)),
    sql: (text: string) => writeIn(path, text),
    rows: (text: string) => rowsIn(path, text),
    claim: (mark: string, session = 1, only?: number) => queue.claim(session, (line) => chooseDelivery({ ...line, waiting: line.waiting.filter(({ id }) => id === (only ?? id)) }, { session, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, now), (now += 10_000)),
    part: (where: RoomPlace = { kind: "newest" }) => shown.part(1, where) ?? assert.fail(),
    calls: () => (shown.part(1, { kind: "newest" }) ?? assert.fail()).messages.map(({ calls }) => calls.map(({ bot, delivery, state, reason }) => [bot, delivery, state, reason])),
  };
}

const countingFrom = (countingSinceMilliseconds: number): RoomClock => ({ countingSinceMilliseconds, isPaused: false, isConnected: true, workOf: () => null });
const ids = (messages: readonly SavedRoomLine[]) => messages.map(({ id }) => id);

test("the messages come in parts, from the newest, always in the order of the room", async (context) => {
  const { sql, part, shown, rooms } = await page(context);
  rooms.createRoom({ project: 1, name: "other", members: [] }, 1);
  sql(`with recursive number (n) as (select 1 union all select n + 1 from number where n < 240) insert into message (project, author, text, created_ms, room) select 1, 'user', n, n, 1 + (n % 2) from number`);
  const newest = part();
  assert.deepEqual([newest.messages.length, newest.messages.at(-1)?.id, newest.messages[0]?.id, newest.hasMore], [mostLines, 240, 142, true]);
  const older = part({ kind: "before", message: 142 });
  assert.deepEqual([older.messages.at(-1)?.id, older.messages[0]?.id, older.hasMore], [140, 42, true]);
  const first = part({ kind: "before", message: 42 });
  assert.deepEqual([ids(first.messages).slice(0, 2), first.messages.length, first.hasMore], [[2, 4], 20, false]);
  const next = part({ kind: "after", message: 100 });
  assert.deepEqual([ids(next.messages).slice(0, 2), next.messages.at(-1)?.id, next.hasMore], [[102, 104], 200, true]);
  assert.deepEqual([ids(part({ kind: "after", message: 236 }).messages), part({ kind: "after", message: 236 }).hasMore], [[238, 240], false]);
  assert.equal(shown.part(9, { kind: "newest" }), null);
});

test("long messages make a part shorter, and none is skipped between two parts", async (context) => {
  const { write, part } = await page(context);
  Array.from({ length: 12 }, (_, index) => write(`${index} ${"x".repeat(99_000)}`));
  const newest = part();
  assert.deepEqual([ids(newest.messages), newest.hasMore], [[8, 9, 10, 11, 12], true]);
  assert.deepEqual(ids(part({ kind: "before", message: 8 }).messages), [3, 4, 5, 6, 7]);
  assert.deepEqual(ids(part({ kind: "after", message: 2 }).messages), [3, 4, 5, 6, 7]);
});

test("each call has the state and the reason of the delivery that has it now", async (context) => {
  const { write, claim, change, calls, rooms } = await page(context);
  write("@ant one");
  write("@ant two, @bay and not @@bay");
  assert.deepEqual(calls(), [[[1, 1, "waiting", null]], [[1, 1, "waiting", null], [2, 2, "waiting", null]]]);
  claim("m");
  change(1, { kind: "sendAnswered", mark: "m", report: { kind: "refused", reason: "notIdle" } });
  assert.deepEqual(calls()[0], [[1, 1, "waiting", "the agent wasn't idle"]]);
  claim("n");
  change(1, { kind: "markFound", mark: "n" });
  write("@ant three");
  assert.deepEqual(calls().map((line) => line[0]), [[1, 1, "arrived", null], [1, 1, "arrived", null], [1, 3, "waiting", null]]);
  change(1, { kind: "terminalEnded", mark: "n", turn: { kind: "failed", reason: "Example", isTemporary: true } });
  assert.deepEqual(calls()[1]?.[0], [1, 1, "failed", "the terminal ended"]);
  change(3, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls()[2], [[1, 3, "cancelled", "cancelled by the user"]]);
  rooms.callAgain(1, 5);
  assert.deepEqual(calls().map((line) => line[0]?.slice(1, 3)), [[4, "waiting"], [4, "waiting"], [3, "cancelled"]]);
  rooms.removeMember(1, 2, 9);
  assert.deepEqual(calls()[1]?.[1], [2, 2, "cancelled", "the bot left the room"]);
});

test("a call that hc refused and was cancelled later shows as cancelled, also when it had joined another one", async (context) => {
  const { write, claim, change, calls, rooms } = await page(context);
  write("@ant one");
  claim("m");
  write("@ant two");
  change(1, { kind: "sendAnswered", mark: "m", report: { kind: "refused", reason: "notIdle" } });
  assert.deepEqual(calls(), [[[1, 2, "waiting", null]], [[1, 2, "waiting", null]]]);
  change(2, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls(), [[[1, 2, "cancelled", "cancelled by the user"]], [[1, 2, "cancelled", "cancelled by the user"]]]);
  assert.equal(rooms.callAgain(1, 5).kind, "turnNotFailed");
});

test("the calls of a message come in its order, without the names that call nobody, and each cancelled one has its own delivery", async (context) => {
  const { write, change, calls } = await page(context);
  write("@bay then @ant");
  change(2, { kind: "cancelled", by: "user" });
  write("@ant, not @@bay");
  change(3, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls().map((line) => line.map((call) => call.slice(0, 3))), [[[2, 1, "waiting"], [1, 2, "cancelled"]], [[1, 3, "cancelled"]]]);
});

test("a call over the limit that joins a waiting one changes the summary", async (context) => {
  const { rooms, shown, sql, write, claim } = await page(context);
  sql("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, '@ant', 1, 1, 3); insert into mention (message, bot, position, kind) values (1, 1, 0, 'over the limit')");
  write("@ant");
  const waiting = () => shown.summaries()?.[0]?.openCalls.map(({ delivery, waitingMessages }) => [delivery, waitingMessages]);
  assert.deepEqual(waiting(), [[1, 1]]);
  assert.equal(rooms.callOverLimit(1, 1, 5).kind, "joinedWaitingCall");
  assert.deepEqual(waiting(), [[1, 2]]);
  claim("m");
  write("@ant again");
  rooms.createRoom({ project: 1, name: "other", members: [1] }, 1);
  writeInRoom(rooms, 2, "@ant", 2);
  assert.deepEqual(waiting(), [[1, 0], [2, 1]]);
  write("@bay");
  assert.deepEqual(waiting(), [[1, 0], [2, 1], [4, 1]]);
});

test("a cancelled call has the delivery where it waited last, also when the user made it late or sent it again", async (context) => {
  const { rooms, sql, write, change, claim, calls } = await page(context);
  sql("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, '@ant', 1, 1, 3); insert into mention (message, bot, position, kind) values (1, 1, 0, 'over the limit')");
  write("@ant");
  change(1, { kind: "cancelled", by: "user" });
  rooms.callOverLimit(1, 1, 5);
  rooms.removeMember(1, 1, 9);
  assert.deepEqual(calls(), [[[1, 2, "cancelled", "the bot left the room"]], [[1, 1, "cancelled", "cancelled by the user"]]]);
  write("@bay");
  claim("m", 2);
  change(3, { kind: "sendDoubted" });
  change(3, { kind: "sentAgain", isKnown: false });
  change(4, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls()[2], [[2, 4, "cancelled", "cancelled by the user"]]);
});

([["failed", { kind: "failed", reason: "Example", isTemporary: true }], ["interrupted", { kind: "open" }]] as const).forEach(([state, turn]) => test(`a call whose turn ended as ${state}, was made again and was cancelled before the send still has that turn, and can be made again`, async (context) => {
  const { rooms, write, change, claim, calls } = await page(context);
  write("@ant");
  claim("m");
  change(1, { kind: "markFound", mark: "m" });
  change(1, { kind: "terminalEnded", mark: "m", turn });
  rooms.callAgain(1, 5);
  change(2, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls(), [[[1, 1, state, "the terminal ended"]]]);
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "called", delivery: 3 });
}));

test("the Inbox gets the number of the message that called the bot in the room, and null for a direct message", async (context) => {
  const { inbox, queue, write, change, claim } = await page(context);
  write("nobody is called");
  write("@ant one");
  queue.saveUserMessage({ project: 1, to: [1], text: "direct" }, 3);
  [1, 2].forEach((delivery) => {
    claim(`m${delivery}`, 1, delivery);
    change(delivery, { kind: "markFound", mark: `m${delivery}` });
    change(delivery, { kind: "terminalEnded", mark: `m${delivery}`, turn: { kind: "failed", reason: "Example", isTemporary: true } });
  });
  assert.deepEqual(inbox.troubles(9).ended.map(({ room, message, text }) => [room, message, text]), [[1, 2, "@ant one"], [null, null, "direct"]]);
});

test("a call that waited when the copy was made has its delivery, with the reason, in the restored team", async (context) => {
  const { store, write, place } = await page(context);
  write("@bay @ant");
  const day = await store.copyDaily("2026-01-01").then(() => readdirSync(join(place, "team", "copies")));
  const folder = join(place, "restored");
  mkdirSync(folder, { mode: 0o700 });
  copyFileSync(join(place, "team", "copies", day[0] ?? assert.fail()), join(folder, "team.db"));
  const restored = await openTeam({ rules: deliveryRules, folder, now: () => 9 });
  context.after(restored.close);
  const [line] = restored.roomsPage.lines(1, { kind: "newest" }, 5) ?? assert.fail();
  assert.deepEqual(line?.calls.map(({ delivery, state, reason }) => [delivery, state, reason]), [[1, "cancelled", "restored from a copy, may have been sent"], [2, "cancelled", "restored from a copy, may have been sent"]]);
});

test("every change of a room tells the open pages", async (context) => {
  const { rooms } = await page(context);
  let told = 0;
  const announced = announcedRooms(rooms, () => void (told += 1), () => undefined);
  const changes = [
    () => announced.createRoom({ project: 1, name: "x", members: [] }, 1), () => announced.renameRoom(1, "y"), () => announced.removeMember(1, 1, 1), () => announced.addMember(1, 1),
    () => writeInRoom(announced, 1, "x"), () => announced.callAgain(9, 5), () => announced.callOverLimit(9, 1, 5), () => announced.removeRoom(1, 1),
  ];
  assert.deepEqual(changes.map((change) => (change(), told)), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("a call over the limit has no delivery, and the author keeps its name after it is removed", async (context) => {
  const { sql, part, store, rooms, calls, write, change } = await page(context);
  sql("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, '@ant', 1, 1, 3); insert into mention (message, bot, position, kind) values (1, 1, 0, 'over the limit')");
  assert.deepEqual(part().messages[0], { id: 1, atMilliseconds: 1, author: { kind: "bot", bot: 2, name: "bay" }, text: "@ant", quote: null, isContinuation: false, isLastContinuation: false, calls: [{ bot: 1, name: "ant", kind: "over the limit", delivery: null, state: null, reason: null, detail: null }], leftWork: [], thread: null });
  write("@ant");
  change(1, { kind: "cancelled", by: "user" });
  assert.deepEqual(calls()[0], [[1, null, null, null]]);
  rooms.callOverLimit(1, 1, 5);
  assert.deepEqual(calls()[0], [[1, 2, "waiting", null]]);
  store.removeBot(2, 2);
  assert.deepEqual(part().messages[0]?.author, { kind: "bot", bot: 2, name: "bay" });
});

test("the summary of a room changes with each message, call and end of a call, and is null when the database can't be read", async (context) => {
  const { write, claim, change, shown, rooms, sql } = await page(context);
  const summary = () => shown.summaries()?.map(({ members, lastMessage, lastCall, openCalls }) => [members, lastMessage, lastCall, openCalls.map(({ bot, message, state, reason }) => [bot, message, state, reason])]);
  assert.deepEqual(summary(), [[[2, 1], 0, 0, []]]);
  write("@ant one");
  assert.deepEqual(summary(), [[[2, 1], 1, 1, [[1, 1, "waiting", null]]]]);
  claim("m");
  assert.deepEqual(summary(), [[[2, 1], 1, 1, [[1, 1, "sending", null]]]]);
  change(1, { kind: "markFound", mark: "m" });
  change(1, { kind: "turnRead", mark: "m", turn: { kind: "stopped" } });
  assert.deepEqual(summary(), [[[2, 1], 1, 1, []]]);
  rooms.removeRoom(1, 9);
  assert.deepEqual(summary(), []);
  sql("alter table room rename to lost");
  assert.equal(shown.summaries(), null);
});

test("the summary of a room has the beginning of its last message, which is always the one of its number", async (context) => {
  const { shown, write, store, rooms, sql, rows } = await page(context);
  const last = () => shown.summaries()?.map(({ lastMessage, lastLine }) => [lastMessage, lastLine])[0];
  assert.deepEqual(last(), [0, null]);
  write(`${" \n".repeat(3000)}first\n\tline \u202e${"x".repeat(300)}`);
  assert.deepEqual(last(), [1, { author: { kind: "user", name: null }, atMilliseconds: 2, text: `first\nline ${"x".repeat(189)}` }]);
  sql("insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 2, 'of a bot', 9, 1)");
  const ofBot = [2, { author: { kind: "bot", bot: 2, name: "bay" }, atMilliseconds: 9, text: "of a bot" }];
  assert.deepEqual(last(), ofBot);
  sql("insert into room (project, name, created_ms, parent, first_message) values (1, '', 9, 1, 2); insert into message (project, author, text, created_ms, room) values (1, 'user', 'in a thread', 10, 2)");
  store.saveMessage({ session: 1, to: ["bay"], text: "direct" }, 11);
  assert.deepEqual(last(), ofBot);
  rooms.removeMember(1, 2, 12);
  store.removeBot(2, 13);
  assert.deepEqual(last(), ofBot);
  sql("insert into message (project, author, text, created_ms, room) values (1, 'app', char(8238), 14, 1)");
  assert.deepEqual(last(), [Number(rows("select max(id) from message")[0]), { author: { kind: "app", name: null }, atMilliseconds: 14, text: "" }]);
});

test("the summary of a room has only its own calls, and no direct message", async (context) => {
  const { store, rooms, shown, write, change } = await page(context);
  rooms.createRoom({ project: 1, name: "other", members: [1, 2] }, 1);
  const summary = () => shown.summaries()?.map(({ lastCall, openCalls }) => [lastCall, openCalls.map(({ delivery, bot }) => [delivery, bot])]);
  write("@bay");
  writeInRoom(rooms, 2, "@ant", 2);
  store.saveMessage({ session: 2, to: ["ant"], text: "direct" }, 2);
  assert.deepEqual(summary(), [[1, [[1, 2]]], [2, [[2, 1]]]]);
  change(1, { kind: "cancelled", by: "user" });
  assert.deepEqual(summary(), [[1, []], [2, [[2, 1]]]]);
});

const waiting = (bot: number) => ({ bot, message: 1, kind: "waits", for: null, untilMilliseconds: null });

test("the state has the order of the bots called, without a promise of time while they can't answer", async (context) => {
  const { shown, write, sessions, store, sql, rooms } = await page(context);
  write("@bay @ant");
  const turns = () => shown.summaries()?.[0]?.turns;
  assert.deepEqual(turns(), [waiting(2), waiting(1)]);
  sessions.turnOff(2, null, 2);
  assert.deepEqual(turns(), [{ bot: 2, message: 1, kind: "passed", because: "botOff" }, waiting(1)]);
  sessions.end(2, 2, null);
  sessions.begin(2, "another", 3);
  sql("update session set held = 'stopped' where bot = 2 and ended_ms is null");
  assert.deepEqual(turns(), [{ bot: 2, message: 1, kind: "passed", because: "botHeld" }, waiting(1)]);
  store.removeBot(2, 4);
  assert.deepEqual(turns(), [waiting(1)]);
  rooms.removeMember(1, 1, 5);
  assert.deepEqual(turns(), []);
});

test("the turn of the second bot begins at the saved end of the first, also in a server that starts again", async (context) => {
  const place = temporaryFolder(context);
  const open = () => openTeam({ rules: deliveryRules, folder: join(place, "team"), now: () => 1 });
  const first = await open();
  first.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay"].forEach((name, index) => {
    mkdirSync(join(place, name));
    first.store.createBot({ project: 1, name, agent: "droid", folder: join(place, name), description: "", reusesFolder: false }, 1);
    first.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  first.rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  writeInRoom(first.rooms, 1, "@ant @bay", 10);
  first.queue.claim(1, (line) => chooseDelivery(line, { session: 1, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, "m", 20_000), 20_000);
  first.queue.change(1, (saved, time) => afterEvent(saved, { kind: "markFound", mark: "m" }, time), 20_001);
  first.queue.change(1, (saved, time) => afterEvent(saved, { kind: "terminalEnded", mark: "m", turn: { kind: "failed", reason: "Example", isTemporary: true } }, time), 50_000);
  const turns = ({ roomTurns }: typeof first) => roomTurns.roomLines().flatMap((line) => turnsIn(line, countingFrom(0), 60_000).turns);
  const expected = [{ bot: 2, message: 1, kind: "next", untilMilliseconds: 50_000 + turnMilliseconds }];
  assert.deepEqual(turns(first), expected);
  await first.close();
  const second = await open();
  context.after(second.close);
  assert.deepEqual(turns(second), expected);
});

test("only the first call made of a delivery counts, also after the claim, and a call that the user made late comes last", async (context) => {
  const { rooms, shown, sql, write, claim } = await page(context);
  sql("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, '@ant', 1, 1, 3); insert into mention (message, bot, position, kind) values (1, 1, 0, 'over the limit')");
  const turns = () => shown.summaries()?.[0]?.turns.map(({ bot, message, kind }) => [bot, message, kind]);
  write("@ant @bay");
  assert.deepEqual(turns(), [[1, 2, "waits"], [2, 2, "waits"]]);
  rooms.callOverLimit(1, 1, 5);
  write("@bay @ant");
  assert.deepEqual(turns(), [[1, 2, "waits"], [2, 2, "waits"]]);
  claim("m");
  assert.deepEqual(turns(), [[1, 2, "answering"], [2, 2, "waits"]]);
});

test("two rooms that call the same bots in opposite orders don't wait for each other", async (context) => {
  const { rooms, roomTurns, write, claim } = await page(context);
  rooms.createRoom({ project: 1, name: "other", members: [1, 2] }, 1);
  write("@ant @bay");
  writeInRoom(rooms, 2, "@bay @ant", 2);
  const turns = (now: number) => roomTurns.roomLines().map((line) => turnsIn(line, countingFrom(0), now).turns.map((turn) => [turn.bot, turn.kind === "passed" ? turn.because : turn.kind]));
  assert.deepEqual(turns(3), [[[1, "next"], [2, "waits"]], [[2, "next"], [1, "waits"]]]);
  assert.deepEqual(turns(3 + turnMilliseconds), [[[1, "noAnswer"], [2, "next"]], [[2, "noAnswer"], [1, "next"]]]);
  claim("a");
  claim("b", 2, 3);
  assert.deepEqual(turns(3), [[[1, "answering"], [2, "waits"]], [[2, "answering"], [1, "waits"]]]);
});
