import assert from "node:assert/strict";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { migrate, readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { LiveBot } from "../server/core/team/live.ts";
import { linesOf } from "../server/core/team/inbox-lines.ts";
import { createRoomsPage } from "../server/core/team/rooms-page.ts";
import { createSearch } from "../server/core/team/search.ts";
import { turnsIn } from "../server/core/team/room-turns.ts";
import { hour, names, rules, world } from "./room-world.ts";
import { createOldTeam, rowsIn, temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

let requests = 0;
const newRequest = () => `00000000-0000-4000-8000-${String((requests += 1)).padStart(12, "0")}`;

// The room 1 has the bots 1 to 3. Its first message is of maple, and has the number 2.
async function threads(context: TestContext) {
  const it = await world(context);
  const { ask, receive, clock } = it;
  const saveIn = (first: number, text: string, changes: { readonly request?: string; readonly quoted?: number } = {}) => {
    const { rooms } = it.team();
    return rooms.saveInThread({ first, text, request: newRequest(), expected: rooms.callsInThread(first, text)?.bots ?? [], ...changes }, clock.now);
  };
  ask("@maple begin");
  receive(1).end("The plan of maple");
  return {
    ...it, saveIn,
    reply: (text: string, first = 2) => {
      const saved = saveIn(first, text);
      return saved.kind === "saved" ? saved : assert.fail(saved.kind);
    },
    placeOf: (text: string) => rowsIn(it.path, `select room.parent, room.first_message from message join room on room.id = message.room where message.text = '${text}'`)[0],
  };
}

const work = { key: "w", kind: "command", name: "build", startedAtMilliseconds: 1 } as const;
const wholeIn = (text: string) => text.includes("ends\n</guild-message>");
const inThread = [1, 2];
const inRoom = [null, null];

test("a thread begins with its first message, and its answer enters it while the room goes on", async (context) => {
  const { reply, receive, ask, placeOf, team } = await threads(context);
  assert.deepEqual(team().rooms.callsInThread(2, "@biscuit and @pebble"), { bots: [2, 3], absent: null });
  assert.deepEqual(reply("@biscuit why?").bots, [2]);
  ask("@pebble in the room");
  const [answering, other] = [receive(2), receive(3)];
  other.end("answer of the room");
  answering.end("answer of the thread");
  assert.deepEqual(["@biscuit why?", "answer of the thread", "@pebble in the room", "answer of the room"].map(placeOf), [inThread, inThread, inRoom, inRoom]);
  const part = team().roomsPage.threadLines(2, { kind: "newest" }, 10);
  assert.deepEqual([part?.first.text, part?.lines.map(({ text }) => text)], ["The plan of maple", ["answer of the thread", "@biscuit why?"]]);
  assert.deepEqual(team().roomsPage.lines(1, { kind: "newest" }, 10)?.map(({ text }) => text), ["answer of the room", "@pebble in the room", "The plan of maple", "@maple begin"]);
  assert.deepEqual(team().roomsPage.threadLines(1, { kind: "newest" }, 10)?.lines, []);
});

test("a bot receives only the first message and the ones of the thread, and in the room nothing of the thread", async (context) => {
  const { reply, receive, ask } = await threads(context);
  ask("only in the room");
  receive(1).end("PASS");
  reply("said before");
  receive(1).end("PASS");
  reply("@biscuit look");
  const { text, end } = receive(2);
  assert.match(text, /You are biscuit, in a thread of the room "plans"/);
  assert.match(text, /<guild-message from="maple" first="yes">\nThe plan of maple\n<\/guild-message>\n<guild-message from="user">\nsaid before\n<\/guild-message>\n<guild-message from="user" calls-you="yes">\n@biscuit look/);
  assert.doesNotMatch(text, /only in the room|begin\n/);
  end("answer of the thread");
  ask("@biscuit now here");
  const inTheRoom = receive(2).text;
  assert.match(inTheRoom, /You are biscuit, in the room "plans"[^]*The plan of maple[^]*only in the room[^]*now here/);
  assert.doesNotMatch(inTheRoom, /said before|answer of the thread|first="yes"/);
});

test("each thread keeps what the bot has seen, apart from the room and from the other threads", async (context) => {
  const { reply, receive } = await threads(context);
  reply("@biscuit one");
  receive(2).end("PASS");
  reply("@biscuit other", 1);
  receive(2).end("PASS");
  reply("@biscuit two");
  const { text } = receive(2);
  assert.match(text, /@biscuit two/);
  assert.doesNotMatch(text, /@biscuit (one|other)/);
});

test("the first message goes whole once in a session, and then only its beginning", async (context) => {
  const { ask, reply, receive, claim, team, clock } = await threads(context);
  const long = `begins ${"x".repeat(1000)} ends`;
  const first = ask(long);
  receive(1).end("PASS");
  const number = first.kind === "saved" ? first.message : assert.fail(first.kind);
  const sendTo = (text: string, session = 2) => {
    reply(text, number);
    return claim(2, session) ?? assert.fail();
  };
  const refused = sendTo("@biscuit one");
  assert.ok(wholeIn(refused.text));
  refused.refuse();
  clock.now += 60_000;
  const second = claim(2) ?? assert.fail();
  assert.ok(wholeIn(second.text));
  second.arrive();
  second.end("PASS");
  const third = sendTo("@biscuit two");
  assert.match(third.text, /first="yes" cut="712 characters at the end were left out">\nbegins x/);
  third.arrive();
  third.end("PASS");
  assert.equal(team().sessions.saveConversation(2, "after a clear", clock.now + 1), "saved");
  const fourth = sendTo("@biscuit three");
  assert.ok(wholeIn(fourth.text));
  fourth.arrive();
  fourth.end("PASS");
  team().sessions.end(2, clock.now, null);
  assert.ok(wholeIn(sendTo("@biscuit four", team().sessions.begin(2, "after a clear", clock.now)).text));
});

test("an answer that is too long says in the thread which room refused it", async (context) => {
  const { reply, receive, path } = await threads(context);
  reply("@biscuit why?");
  receive(2).end("x".repeat(200_000));
  const [text, first] = rowsIn(path, "select text, room.first_message from message join room on room.id = message.room where author = 'app'").flat();
  assert.match(String(text), /^biscuit answered in the room "plans", but/);
  assert.equal(first, 2);
});

test("a first message that the conversation lost goes whole again", async (context) => {
  const { ask, reply, receive, path } = await threads(context);
  const first = ask(`begins ${"x".repeat(1000)} ends`);
  receive(1).end("PASS");
  reply("@biscuit one", first.kind === "saved" ? first.message : assert.fail(first.kind));
  const lost = receive(2);
  assert.ok(wholeIn(lost.text));
  lost.lose();
  lost.sendAgain();
  assert.equal(rowsIn(path, "select count(*) from mark where has_first_message = 1").flat()[0], 0);
});

test("a text of a bot in a thread isn't written again in the room, also after a restart, until an hour passes", async (context) => {
  const { reply, receive, write, restart, clock } = await threads(context);
  reply("@biscuit why?");
  receive(2).end("because");
  await restart();
  const again = write(2, "because");
  assert.equal(again.kind, "alreadyThere");
  assert.equal(write(1, "because").kind, "saved");
  assert.equal(write(2, "because", { after: again.kind === "alreadyThere" ? again.message : assert.fail() }).kind, "saved");
  reply("@biscuit and then?");
  receive(2).end("later");
  clock.now += 3_600_000;
  assert.equal(write(2, "later").kind, "saved");
});

test("without a name, the last bot of the thread answers, and before it the author of the first message", async (context) => {
  const { reply, receive, ask, team, saveIn } = await threads(context);
  assert.deepEqual(reply("why?").bots, [1]);
  receive(1).end("because");
  assert.deepEqual(reply("@biscuit and you?").bots, [2]);
  receive(2).end("me too");
  ask("@pebble in the room");
  receive(3).end("the last of the room");
  assert.deepEqual(reply("go on").bots, [2]);
  assert.deepEqual(reply("nobody", 1).bots, []);
  team().rooms.removeMember(1, 3, 1);
  const last = team().roomsPage.lines(1, { kind: "newest" }, 1)?.[0]?.id ?? 0;
  assert.deepEqual(team().rooms.callsInThread(last, "x"), { bots: [], absent: { name: "pebble", because: "left" } });
  assert.equal(saveIn(last, "x").kind, "saved");
  assert.deepEqual(team().rooms.callsInThread(last, "y"), { bots: [], absent: { name: "pebble", because: "left" } });
});

test("the same request opens one thread and saves one message, also after the room was removed", async (context) => {
  const { saveIn, rows, team } = await threads(context);
  const request = newRequest();
  const saved = saveIn(2, "@biscuit x", { request });
  assert.deepEqual([saved.kind, saveIn(2, "@biscuit x", { request })], ["saved", saved]);
  assert.equal(saveIn(2, "another").kind, "saved");
  assert.deepEqual([saveIn(1, "@biscuit x", { request }).kind, saveIn(2, "y", { request }).kind], ["requestReused", "requestReused"]);
  assert.equal(team().rooms.saveMessage({ room: 1, text: "@biscuit x", request, expected: [2] }, 1).kind, "requestReused");
  const threadId = Number(rows("select id from room where parent is not null").flat()[0]);
  assert.equal(team().rooms.saveMessage({ room: threadId, text: "@biscuit x", request, expected: [2] }, 1).kind, "saved");
  assert.deepEqual(rows("select count(*) from room where parent is not null"), [[1]]);
  team().rooms.removeRoom(1, 5);
  assert.deepEqual([saveIn(2, "@biscuit x", { request }), saveIn(2, "new").kind], [saved, "messageNotFound"]);
});

test("a thread begins only in a room, and a refusal saves nothing", async (context) => {
  const { reply, tell, saveIn, rows, team } = await threads(context);
  const { message } = reply("@biscuit x");
  tell(3);
  const direct = Number(rows("select max(id) from message").flat()[0]);
  const before = rows("select (select count(*) from message), (select count(*) from room)");
  assert.deepEqual([message, direct, 99].map((first) => [saveIn(first, "x").kind, team().rooms.callsInThread(first, "x"), team().roomsPage.threadLines(first, { kind: "newest" }, 5)]), [["messageNotFound", null, null], ["messageNotFound", null, null], ["messageNotFound", null, null]]);
  assert.equal(team().rooms.saveInThread({ first: 1, text: "@biscuit x", request: newRequest(), expected: [] }, 1).kind, "callsChanged");
  assert.deepEqual(rows("select (select count(*) from message), (select count(*) from room)"), before);
});

test("a quote in a thread is of its first message or of another one there, and the room refuses it", async (context) => {
  const { saveIn, team } = await threads(context);
  assert.deepEqual([saveIn(2, "x", { quoted: 1 }).kind, saveIn(2, "x", { quoted: 2 }).kind], ["quoteNotFound", "saved"]);
  assert.deepEqual([saveIn(2, "y", { quoted: 1 }).kind, saveIn(2, "y", { quoted: 3 }).kind, saveIn(1, "y", { quoted: 3 }).kind], ["quoteNotFound", "saved", "quoteNotFound"]);
  assert.equal(team().rooms.saveMessage({ room: 1, text: "z", request: newRequest(), expected: [1], quoted: 3 }, 1).kind, "quoteNotFound");
});

test("bots that call each other in a thread stop at the same limit, also when they go through the room", async (context) => {
  const { reply, receive, write, claim, team, calls, lastDepth } = await threads(context);
  reply("@biscuit begin");
  receive(2).end("@pebble one");
  receive(3).end("@biscuit two");
  const third = receive(2);
  assert.deepEqual([write(2, "@maple in the room").kind, lastDepth()], ["saved", 3]);
  third.end("@pebble three");
  assert.deepEqual(calls(), [["@pebble one", 3, "call"], ["@biscuit two", 2, "call"], ["@maple in the room", 1, "over the limit"], ["@pebble three", 3, "over the limit"]]);
  assert.equal(claim(3), null);
  const last = team().roomsPage.threadLines(2, { kind: "newest" }, 1)?.lines[0]?.id ?? 0;
  assert.equal(team().rooms.callOverLimit(last, 3, 1).kind, "called");
  assert.match(receive(3).text, /in a thread of the room[^]*@pebble three/);
});

test("a thread and its room have different bots answering at once, and a bot answers one of them at a time", async (context) => {
  const { reply, ask, receive, claim, team, clock } = await threads(context);
  ask("@biscuit and @pebble in the room");
  reply("@biscuit and @maple in the thread");
  const first = receive(2);
  assert.match(first.text, /in the room "plans"/);
  assert.equal(claim(3), null);
  assert.equal(claim(2), null);
  const lines = team().roomTurns.roomLines();
  const clockOfRooms = { countingSinceMilliseconds: 1, isPaused: false, isConnected: true, workOf: () => null };
  assert.deepEqual(lines.map((line) => turnsIn(line, clockOfRooms, clock.now).turns.map(({ bot, kind }) => [bot, kind])), [[[2, "answering"], [3, "waits"]], [[1, "next"], [2, "passed"]]]);
  assert.match(receive(1).text, /in a thread of the room/);
  first.end("PASS");
  assert.match(receive(3).text, /in the room "plans"/);
});

test("call again, send again and a refused send stay in the thread", async (context) => {
  const { reply, receive, claim, team, clock, path } = await threads(context);
  reply("@biscuit x");
  const failed = receive(2);
  failed.fail();
  assert.equal(team().rooms.callAgain(failed.id, clock.now).kind, "called");
  team().queue.goOn(2, clock.now);
  const again = claim(2) ?? assert.fail();
  assert.match(again.text, /thread of the room[^]*@biscuit x/);
  again.refuse();
  clock.now += 60_000;
  const last = receive(2);
  assert.match(last.text, /thread of the room[^]*@biscuit x/);
  last.lose();
  assert.equal(last.sendAgain()?.resent?.kind, "called");
  writeIn(path, "update session set held = null");
  assert.match(receive(2).text, /thread of the room[^]*@biscuit x/);
  assert.deepEqual(rowsIn(path, "select distinct room.first_message from delivery join room on room.id = delivery.room where delivery.bot = 2"), [[2]]);
});

test("a later text continues in the thread of its answer", async (context) => {
  const { reply, receive, placeOf, team, clock } = await threads(context);
  reply("@biscuit x");
  const turn = receive(2);
  turn.end("the answer", [work]);
  team().laterTexts.settle({ delivery: turn.id, ended: ["w"], later: { turn: "t", text: "@pebble the build passed", works: [] } }, clock.now);
  assert.deepEqual(placeOf("@pebble the build passed"), inThread);
  assert.match(receive(3).text, /thread of the room[^]*the build passed/);
});

test("a bot that joins or leaves the room does it in every thread, with the rules of the room", async (context) => {
  const { reply, receive, claim, team, rows, clock, messages } = await threads(context);
  reply("@biscuit x");
  reply("@pebble y", 1);
  const answering = receive(2);
  const { rooms } = team();
  const members = () => rows("select room.first_message, group_concat(member.bot, ' ' order by member.position) from room join member on member.room = room.id group by room.id order by room.id");
  assert.equal(rooms.removeMember(1, 2, clock.now), "removed");
  assert.equal(rooms.removeMember(1, 3, clock.now), "removed");
  assert.deepEqual(members(), [[null, "1"], [2, "1"], [1, "1"]]);
  assert.deepEqual(rows("select state, reason from delivery where bot = 3 and room > 1"), [["cancelled", "the bot left the room"]]);
  answering.end("late answer");
  assert.ok(!messages().includes("late answer"));
  assert.equal(rows(`select reason from delivery where id = ${answering.id}`).flat()[0], "the bot left the room");
  assert.deepEqual([rooms.addMember(1, 3), rooms.addMember(1, 3)], ["added", "alreadyMember"]);
  assert.deepEqual(members(), [[null, "1 3"], [2, "1 3"], [1, "1 3"]]);
  assert.equal(claim(3), null);
  reply("@pebble come");
  assert.match(receive(3).text, /You have just joined this room\.[^]*@biscuit x[^]*@pebble come/);
});

test("the routes of a room refuse the number of a thread, and no list has it as a room", async (context) => {
  const { reply, team, rows, write } = await threads(context);
  reply("@biscuit x");
  const { rooms, roomsPage, search } = team();
  const id = Number(rows("select id from room where parent = 1").flat()[0]);
  assert.deepEqual([rooms.renameRoom(id, "x"), rooms.removeRoom(id, 1), rooms.addMember(id, 1), rooms.removeMember(id, 1, 1)], ["notFound", "notFound", "roomNotFound", "notFound"]);
  assert.deepEqual([rooms.callsIn(id, "x"), rooms.saveMessage({ room: id, text: "x", request: newRequest(), expected: [] }, 1).kind, roomsPage.lines(id, { kind: "newest" }, 5)], [null, "roomNotFound", null]);
  const own = ["plans"];
  assert.deepEqual([rooms.rooms(1), roomsPage.summaries(), rooms.roomsOf(1)].map((list) => list?.map(({ name }) => name)), [own, own, own]);
  assert.deepEqual(search.names(1).filter(({ kind }) => kind === "room").map(({ name }) => name), own);
  assert.equal(write(1, "x", { room: String(rows(`select name from room where id = ${id}`).flat()[0]) }).kind, "notMember");
  assert.equal(rooms.createRoom({ project: 1, name: "2", members: [] }, 1).kind, "created");
});

test("what shows the place of a message of a thread uses its room", async (context) => {
  const { reply, claim, team, rows } = await threads(context);
  reply("@biscuit unusual words");
  assert.equal(team().rooms.renameRoom(1, "new plans"), "renamed");
  assert.deepEqual(team().queue.listed(2, 5).map(({ roomName }) => roomName), ["new plans"]);
  const letter = claim(2) ?? assert.fail();
  assert.match(letter.text, /room="new plans"/);
  const mark = String(rows(`select mark from delivery where id = ${letter.id}`).flat()[0]);
  assert.deepEqual(team().queue.sentWith(2, [mark]).map(({ room }) => room), [{ id: 1, name: "new plans" }]);
  const search = createSearch({ store: team().search, now: () => 1, after: () => () => undefined, tell: () => undefined });
  const found = search.find(1, "unusual");
  assert.deepEqual(found.kind === "found" && found.results.map(({ place }) => place), [{ kind: "room", room: 1, thread: 2, name: "new plans" }]);
});

test("a bot writes by itself in the thread of its turn, and in the room in any other turn", async (context) => {
  const { reply, receive, write, team, tell, placeOf, rows } = await threads(context);
  team().rooms.createRoom({ project: 1, name: "other", members: [2] }, 1);
  reply("@biscuit look");
  const turn = receive(2);
  const kinds = [write(2, "@pebble one"), write(2, "two", { inRoom: true }), write(2, "three", { room: "other" })];
  assert.deepEqual(kinds.map((saved) => saved.kind === "saved" && saved.isInThread), [true, false, false]);
  assert.deepEqual([placeOf("@pebble one"), placeOf("two"), placeOf("three")], [inThread, inRoom, inRoom]);
  assert.deepEqual(rows("select room from message where text = 'three'"), [[2]]);
  turn.end("PASS");
  assert.match(receive(3).text, /thread of the room[^]*@pebble one/);
  tell(2);
  receive(2);
  assert.equal(write(2, "four").kind, "saved");
  assert.deepEqual(placeOf("four"), inRoom);
});

test("while the app doubts that a delivery of a thread arrived, the bot writes in the room", async (context) => {
  const { reply, receive, write, placeOf } = await threads(context);
  reply("@biscuit look");
  receive(2).lose();
  assert.equal(write(2, "typed in the terminal").kind, "saved");
  assert.deepEqual(placeOf("typed in the terminal"), inRoom);
});

test("a question of the command, repeated in the answer of the turn, closes in the thread of that answer or with it", async (context) => {
  const { ask, reply, receive, write, asked, rows, clock } = await threads(context);
  const numberOf = (text: string) => Number(rows(`select id from message where text = '${text}'`).flat()[0]);
  ask("@biscuit x");
  const turn = receive(2);
  write(2, "@zoe which one?");
  turn.end("Done\n\n@zoe which one?");
  assert.equal(asked().length, 1);
  reply("another subject");
  assert.equal(asked().length, 1);
  reply("the first", numberOf("Done\n\n@zoe which one?"));
  assert.equal(asked().length, 0);
  [1, 2].forEach((bot) => receive(bot).end("PASS"));
  clock.now += 60_000;
  reply("@biscuit y");
  const other = receive(2);
  write(2, "@zoe and now?", { inRoom: true });
  other.end("Ready\n\n@zoe and now?");
  assert.equal(asked().length, 1);
  reply("yes");
  assert.equal(asked().length, 0);
});

test("an answer in a thread leaves another question of the command open, and the same one of an earlier turn", async (context) => {
  const { ask, tell, reply, receive, write, asked, rows, clock, team } = await threads(context);
  team().rooms.createRoom({ project: 1, name: "other", members: [2] }, 1);
  const lastMessage = () => Number(rows("select max(id) from message").flat()[0]);
  tell(2);
  const earlier = receive(2);
  write(2, "@zoe which one?", { room: "other" });
  earlier.end("PASS");
  clock.now += 2 * hour;
  ask("@biscuit x");
  const turn = receive(2);
  write(2, "@zoe another?");
  turn.end("Done\n\n@zoe which one?");
  assert.equal(asked().length, 3);
  reply("the first", lastMessage());
  assert.deepEqual(asked().map(([paragraph]) => paragraph), ["@zoe which one?", "@zoe another?"]);
});

test("the Inbox gives the thread of a question and of a failed call, with one line for each place", async (context) => {
  const { reply, ask, receive, team, rows } = await threads(context);
  reply("@biscuit x");
  receive(2).end("@zoe in the thread?");
  ask("@biscuit y");
  receive(2).end("@zoe in the room?");
  const numberOf = (text: string) => Number(rows(`select id from message where text = '${text}'`).flat()[0]);
  const [first, second] = team().inbox.calls();
  assert.deepEqual([first?.place, second?.place].map((place) => place?.kind === "room" && [place.room, place.thread, place.message]), [[1, 2, numberOf("@zoe in the thread?")], [1, undefined, numberOf("@zoe in the room?")]]);
  assert.ok(second && !("thread" in second.place));
  const pebble = { id: 3, project: 1, name: "pebble", agent: "claude", folder: "/t", state: { kind: "ready" }, address: "t3", oldTerminal: null } as unknown as LiveBot;
  const lines = () => linesOf({ team: { bots: [pebble], queue: { bots: [] } }, calls: team().inbox.calls(), runQuestions: [], pendingChecks: [], waiting: [], endedWaits: [], troubles: team().inbox.troubles(1), questions: [], areQuestionsKnown: true, shown: ({ paragraph }) => paragraph });
  assert.equal(lines().length, 2);
  assert.equal(team().inbox.closeCall(first?.id ?? 0, 1), "closed");
  assert.deepEqual(team().inbox.calls().map(({ id }) => id), [second.id]);
  reply("@pebble z");
  receive(3).fail();
  const [failed] = team().inbox.troubles(1).ended;
  assert.deepEqual([failed?.room, failed?.thread, failed?.message], [1, 2, numberOf("@pebble z")]);
  assert.deepEqual(lines().flatMap((line) => (line.kind === "failed" ? line.failures.map(({ room, thread }) => [room, thread]) : [])), [[1, 2]]);
});

test("an answer in a thread closes the question of its first message, and no other of the room", async (context) => {
  const { ask, receive, write, tell, reply, saveIn, team, asked, rows } = await threads(context);
  ask("@biscuit x");
  receive(2).end("@zoe the first?");
  tell(3);
  receive(3);
  write(3, "@zoe the second?");
  const numberOf = (text: string) => Number(rows(`select id from message where text = '${text}'`).flat()[0]);
  const paragraphs = () => asked().map(([paragraph]) => paragraph);
  const both = ["@zoe the first?", "@zoe the second?"];
  team().roomsPage.threadLines(numberOf("@zoe the first?"), { kind: "newest" }, 5);
  assert.equal(saveIn(numberOf("@zoe the first?"), "x", { quoted: 999 }).kind, "quoteNotFound");
  reply("elsewhere");
  assert.deepEqual(paragraphs(), both);
  reply("yes", numberOf("@zoe the first?"));
  assert.deepEqual(paragraphs(), both.slice(1));
  reply("yes", numberOf("@zoe the second?"));
  assert.deepEqual(paragraphs(), []);
});

test("an answer in a thread closes the question of a later text", async (context) => {
  const { ask, receive, reply, asked, team, clock, rows } = await threads(context);
  ask("@biscuit x");
  const turn = receive(2);
  turn.end("wait", [work]);
  team().laterTexts.settle({ delivery: turn.id, ended: ["w"], later: { turn: "t", text: "@zoe later?", works: [] } }, clock.now);
  assert.equal(asked().length, 1);
  reply("yes", Number(rows("select id from message where text = '@zoe later?'").flat()[0]));
  assert.equal(asked().length, 0);
});

test("the page gets the count of each thread, its newest message and what is open in it", async (context) => {
  const { reply, receive, ask, team, clock, path } = await threads(context);
  const page = createRoomsPage(team().rooms, { ...team().roomsPage, ...team().roomTurns }, () => ({ countingSinceMilliseconds: null, isPaused: false, isConnected: true, workOf: () => null }), () => clock.now);
  const room = () => page.summaries()?.[0] ?? assert.fail();
  const summary = () => page.part(1, { kind: "newest" })?.messages.map(({ id, thread }) => [id, thread]);
  assert.deepEqual([room().lastThreadMessage, room().openThreads], [0, []]);
  assert.deepEqual(summary(), [[1, null], [2, null]]);
  reply("@biscuit why?");
  const [open] = room().openThreads;
  assert.deepEqual([open?.first, open?.openCalls.map(({ bot, state, waitingMessages }) => [bot, state, waitingMessages]), open?.turns.map(({ bot, kind }) => [bot, kind])], [2, [[2, "waiting", 1]], [[2, "waits"]]]);
  assert.ok(open && !("thread" in open));
  assert.deepEqual([room().openCalls, room().turns, room().lastMessage, room().lastThreadMessage], [[], [], 2, 3]);
  clock.now += 5;
  receive(2).end("because");
  writeIn(path, `insert into message (project, author, text, created_ms, room) values (1, 'app', 'notice', ${clock.now + 9}, 2)`);
  assert.deepEqual([room().openThreads, room().lastThreadMessage], [[], 5]);
  assert.deepEqual(summary(), [[1, null], [2, { messages: 2, lastMessage: 5, lastAtMilliseconds: clock.now }]]);
  ask("@pebble x");
  assert.deepEqual([room().openThreads, room().openCalls.length], [[], 1]);
});

test("removing the room closes its threads: the calls that wait, and the questions to the user", async (context) => {
  const { reply, receive, team, rows, clock, asked } = await threads(context);
  team().rooms.createRoom({ project: 1, name: "small", members: [1] }, 1);
  reply("@biscuit and @pebble x");
  receive(2).end("@zoe which one?");
  assert.equal(asked().length, 1);
  assert.equal(team().rooms.removeRoom(1, clock.now), "removed");
  assert.deepEqual([asked(), rows("select reason from delivery where state = 'cancelled'")], [[], [["the room was removed"]]]);
  assert.deepEqual(rows("select removed_ms is not null from room order by id").flat(), [1, 0, 1]);
  assert.deepEqual(rows("select room from member").flat(), [2]);
  assert.equal(team().roomsPage.threadLines(2, { kind: "newest" }, 5), null);
});

test("a message of the user in the room doesn't close a question of a thread", async (context) => {
  const { reply, receive, ask, asked } = await threads(context);
  reply("@biscuit x");
  receive(2).end("@zoe which one?");
  ask("other subject");
  assert.equal(asked().length, 1);
  reply("this one");
  assert.equal(asked().length, 0);
});

test("a restored copy sends a call of a thread again in the thread, and names its room", async (context) => {
  const { reply, rows, path, team, restart } = await threads(context);
  reply("@biscuit x");
  writeIn(path, "update team set is_copy = 1");
  await restart();
  const [restored] = team().restores.restoredMessages(1, null, 5) ?? [];
  assert.equal(restored?.room?.name, "plans");
  const id = Number(rows("select delivery from restored_delivery").flat()[0]);
  assert.equal(team().restores.sendRestored(id, 1).kind, "sent");
  assert.deepEqual(rows("select room.first_message, delivery.bot from delivery join room on room.id = delivery.room where state = 'waiting'"), [[2, 2]]);
});

test("the migration keeps every room, message and delivery, and none becomes a thread", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const known = readMigrations();
  const number = known.findIndex(({ sql }) => sql.includes("add column first_message"));
  const path = createOldTeam(folder, known.slice(0, number));
  writeIn(path, `
    insert into project (name, card_prefix) values ('one', 'ONE');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'maple', 'claude', '/a', 1);
    insert into session (bot, opened_ms) values (1, 1);
    insert into room (project, name, created_ms, removed_ms) values (1, 'plans', 1, null), (1, 'old', 1, 2);
    insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 1, 0, 0);
    insert into message (project, author, text, created_ms, room) values (1, 'user', '@maple', 1, 1);
    insert into mention (message, bot, position, kind, waits) values (1, 1, 0, 'call', 1);
    insert into delivery (message, project, bot, room) values (1, 1, 1, 1);`);
  const tables = ["room", "member", "message", "mention", "delivery"];
  const before = tables.map((table) => rowsIn(path, `select * from ${table}`));
  withDatabase(path, (database) => known.slice(number, number + 1).forEach((migration) => migrate(database, migration)));
  assert.deepEqual(tables.map((table) => rowsIn(path, `select * from ${table}`)), before.map((rows, index) => (index === 0 ? rows.map((row) => [...(row as readonly unknown[]), null, null]) : rows)));
  const team = await openTeam({ rules, folder, now: () => 9, migrations: known });
  assert.equal(team.roomsPage.summaries().length, 1);
  await team.close();
});

const tagsIn = (text: string) =>
  [...text.replaceAll(/<guild-quote[^]*?<\/guild-quote>\n/g, "").matchAll(/<guild-message ([^>]*)>\n[^<]*?#(\d+)#/g)].map(([, attributes = "", tag]) => ({ tag: Number(tag), isCall: attributes.includes('calls-you="yes"'), isFirst: attributes.includes('first="yes"') }));

const count = (counts: Map<string, number>, bot: number, text: string) => tagsIn(text).filter(({ isCall }) => isCall).forEach(({ tag }) => counts.set(`${bot} ${tag}`, (counts.get(`${bot} ${tag}`) ?? 0) + 1));

// The bots call each other in the room and in two threads, with failures, restarts and later texts.
// Each call must arrive once, each text in its own place, and the calls must end without the user.
async function simulate(context: TestContext, seed: number) {
  let state = seed * 7919 + 13;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const isLikely = (chance: number) => random() < chance;
  const { team, clock, claim, write, restart, ask, saveIn, rows } = await threads(context);
  const bots = [1, 2, 3];
  const open = new Map<number, NonNullable<ReturnType<typeof claim>>>();
  const arrivals = new Map<string, number>();
  const wanted = new Map<string, number>();
  const places = new Map<number, number>();
  let texts = 0;
  let answered = 0;
  const callAll = (bot: number, place: number) => {
    places.set((texts += 1), place);
    return `${bots.filter((other) => other !== bot).map((other) => `@${names[other - 1]}`).join(" ")} #${texts}#`;
  };

  async function step(isUserHere: boolean): Promise<void> {
    clock.now += 60_000 + Math.floor(random() * hour / 3);
    const bot = bots[Math.floor(random() * bots.length)] ?? 1;
    if (isLikely(0.04)) await restart();
    const turn = open.get(bot);
    if (!turn) {
      const letter = claim(bot);
      if (!letter) return;
      if (isLikely(0.1)) return void letter.refuse();
      letter.arrive();
      count(arrivals, bot, letter.text);
      tagsIn(letter.text).filter(({ isFirst }) => !isFirst).forEach(({ tag }) => assert.equal(places.get(tag), letter.room, `seed ${seed}: the text ${tag} arrived in another place`));
      return void open.set(bot, letter);
    }
    if (isLikely(0.2)) {
      const isForRoom = isLikely(0.5);
      write(bot, callAll(bot, isForRoom ? 1 : (turn.room ?? 0)), { inRoom: isForRoom });
    }
    if (isLikely(0.4)) return;
    open.delete(bot);
    if (!isLikely(0.15)) {
      const leavesWork = isLikely(0.3);
      turn.end(callAll(bot, turn.room ?? 0), leavesWork ? [work] : []);
      answered += 1;
      if (leavesWork) team().laterTexts.settle({ delivery: turn.id, ended: ["w"], later: { turn: `t${texts}`, text: callAll(bot, turn.room ?? 0), works: [] } }, clock.now);
      return;
    }
    turn.fail();
    team().queue.goOn(bot, clock.now);
    if (isUserHere && team().rooms.callAgain(turn.id, clock.now).kind === "called") count(wanted, bot, turn.text);
  }

  const begin = () => {
    saveIn(2, callAll(0, 2));
    saveIn(1, callAll(0, 3));
    ask(callAll(0, 1));
  };
  begin();
  assert.deepEqual(rows("select id, first_message from room where parent is not null order by id"), [[2, 2], [3, 1]]);
  for (let index = 0; index < 80; index += 1) {
    if (index === 40) begin();
    await step(true);
  }
  let left = 600;
  for (; left > 0 && rows("select 1 from delivery where ended_ms is null").length > 0; left -= 1) await step(false);
  assert.ok(left > 0, `seed ${seed}: the calls never ended`);
  const calls = rows("select mention.bot, message.text, message.room from mention join message on message.id = mention.message where mention.kind = 'call' and message.text like '%#'").map((row) => {
    const [bot, text, room] = row as readonly unknown[];
    return { call: `${bot} ${Number(/#(\d+)#/.exec(String(text))?.[1])}`, tag: Number(/#(\d+)#/.exec(String(text))?.[1]), room };
  });
  calls.forEach(({ call, tag, room }) => {
    assert.equal(arrivals.get(call) ?? 0, 1 + (wanted.get(call) ?? 0), `seed ${seed}: ${call}`);
    assert.equal(room, places.get(tag), `seed ${seed}: ${tag} was saved in another place`);
  });
  return { calls: calls.length, answered };
}

for (const seed of [1, 2, 3, 4]) {
  test(`calls in a room and in two threads arrive once, each in its place, and end (${seed})`, async (context) => {
    const { calls, answered } = await simulate(context, seed);
    context.diagnostic(`${calls} calls, ${answered} answers`);
    assert.ok(calls > 20 && answered > 10);
  });
}
