import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { migrate, readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { createQuotes } from "../server/adapters/sqlite/quotes.ts";
import { createRoomQueue } from "../server/adapters/sqlite/room-queue.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Author } from "../server/core/ports/deliveries.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { goOnText, textToSend } from "../server/core/team/text.ts";
import { writeInRoom } from "./room-messages.ts";
import { createMessageImages } from "../server/adapters/sqlite/message-images.ts";
import { rowsIn, temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

const names = ["ant", "bay", "cod"];
const bot = (id: number): Author => ({ kind: "bot", bot: id });

const request = "00000000-0000-4000-8000-000000000001";
const refusedBy = (mark: string): DeliveryEvent => ({ kind: "sendAnswered", mark, report: { kind: "refused", reason: "notIdle" } });

async function room(context: TestContext, members: readonly number[] = [1, 2, 3]) {
  const place = temporaryFolder(context);
  const { store, sessions, queue, rooms, ...team } = await openTeam({ rules: deliveryRules, folder: join(place, "team"), now: () => 1 });
  const closing = { done: null as Promise<void> | null };
  const close = () => (closing.done ??= team.close());
  context.after(close);
  ["one", "two"].forEach((name) => store.createProject({ name, cardPrefix: name }));
  [...names, "other"].forEach((name, index) => {
    mkdirSync(join(place, name));
    store.createBot({ project: name === "other" ? 2 : 1, name, agent: "droid", folder: join(place, name), description: `The ${name}`, reusesFolder: false }, 1);
    sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  assert.deepEqual(rooms.createRoom({ project: 1, name: "plans", members }, 1), { kind: "created", id: 1 });
  const path = join(place, "team", "team.db");
  const change = (delivery: number, event: DeliveryEvent) => queue.change(delivery, (saved, now) => afterEvent(saved, event, now), 5);
  const claim = (mark: string, id = 1, now = 5) => queue.claim(id, (line) => chooseDelivery(line, { session: id, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, now), now);
  const arrive = (delivery: number, mark: string) => change(delivery, { kind: "markFound", mark });
  const fail = (delivery: number, mark: string) => change(delivery, { kind: "terminalEnded", mark, turn: { kind: "failed", reason: "Example", isTemporary: true } });
  return {
    path, store, queue, rooms, close, change, claim, arrive, fail,
    rows: (sql: string) => rowsIn(path, sql),
    seen: (id = 1) => rowsIn(path, `select seen from member where bot = ${id}`)[0],
    write: (text: string) => writeInRoom(rooms, 1, text),
    writeAs: (author: Author, text: string, depth = 1) => withDatabase(path, (database) => createRoomQueue(database, deliveryRules.rooms, createQuotes(database, deliveryRules), createMessageImages(database, path)).post({ room: 1, author, text, depth }, 2)),
    receive: (delivery: number, mark: string, id = 1) => {
      const letter = claim(mark, id) ?? assert.fail("Nothing was claimed");
      assert.equal(letter.delivery.id, delivery);
      arrive(delivery, mark);
      return letter.text;
    },
    failed: (delivery: number, mark: string) => {
      claim(mark);
      arrive(delivery, mark);
      fail(delivery, mark);
    },
  };
}

test("a room has the bots of its project, in order, and a name of its own", async (context) => {
  const { rooms, rows, store, path } = await room(context, [3, 1, 3]);
  assert.deepEqual(rooms.rooms(1), [{ id: 1, project: 1, name: "plans", members: [{ bot: 3, name: "cod" }, { bot: 1, name: "ant" }] }]);
  assert.deepEqual(rooms.rooms(2), []);
  const create = (changes: Partial<Parameters<typeof rooms.createRoom>[0]>) => rooms.createRoom({ project: 1, name: "new", members: [], ...changes }, 1).kind;
  assert.deepEqual([create({ project: 9 }), create({ name: "plans" }), create({ members: [1, 4] }), create({ members: [9] })], ["projectNotFound", "nameTaken", "botNotFound", "botNotFound"]);
  ["", " a", "a ", "a\nb", "a\u200bb", "a".repeat(51)].forEach((name) => assert.equal(create({ name }), "invalidName", JSON.stringify(name)));
  writeIn(path, "update bot set removing_ms = 1 where id = 2");
  assert.equal(create({ members: [2] }), "botNotFound");
  store.removeBot(3, 1);
  assert.equal(create({ members: [3] }), "botNotFound");
  assert.equal(rows("select * from room").length, 1);
  assert.deepEqual([create({ name: "New plans" }), create({ project: 2, name: "plans" })], ["created", "created"]);
  assert.deepEqual([rooms.renameRoom(1, "New plans"), rooms.renameRoom(1, " "), rooms.renameRoom(9, "x"), rooms.renameRoom(1, "plans"), rooms.renameRoom(1, "jose\u0301")], ["nameTaken", "invalidName", "notFound", "renamed", "renamed"]);
  assert.equal(rooms.rooms(1)[0]?.name, "jos\u00e9");
});

test("a message is saved with its mentions, and calls each bot once", async (context) => {
  const { write, writeAs, rows } = await room(context);
  assert.deepEqual(write("@bay and @ant, not @@cod"), { kind: "saved", message: 1, bots: [2, 1] });
  assert.deepEqual(rows("select message, bot, position, kind from mention order by position"), [[1, 2, 0, "call"], [1, 1, 1, "call"], [1, 3, 2, "name"]]);
  assert.deepEqual(rows("select message, bot, room, state from delivery"), [[1, 2, 1, "waiting"], [1, 1, 1, "waiting"]]);
  writeAs(bot(3), "@ant", 2);
  assert.deepEqual(rows("select author, author_bot, room, depth from message"), [["user", null, 1, 0], ["bot", 3, 1, 2]]);
  assert.equal(rows("select * from delivery").length, 2);
});

test("a message without a name calls the last bot that wrote, and says if it left or was removed", async (context) => {
  const { write, writeAs, rooms, store } = await room(context);
  const calls = () => {
    const called = rooms.callsIn(1, "go on") ?? assert.fail();
    const saved = write("go on");
    assert.deepEqual(saved.kind === "saved" && saved.bots, called.bots);
    return [called.bots, called.absent];
  };
  assert.deepEqual(calls(), [[], null]);
  writeAs(bot(1), "a");
  writeAs(bot(2), "b");
  assert.deepEqual(calls(), [[2], null]);
  rooms.createRoom({ project: 1, name: "other", members: [2] }, 1);
  rooms.removeMember(1, 2, 3);
  assert.deepEqual(calls(), [[], { name: "bay", because: "left" }]);
  store.removeBot(2, 3);
  assert.deepEqual(calls(), [[], { name: "bay", because: "removed" }]);
});

test("the claim saves what is read and the depth with the sending, and the text uses the names of that moment", async (context) => {
  const { write, writeAs, claim, store, rows, seen } = await room(context);
  writeAs(bot(2), "before", 1);
  write("@ant look");
  store.renameBot(1, "ant2");
  store.renameBot(2, "bay2");
  const letter = claim("m") ?? assert.fail();
  assert.equal(letter.delivery.room, 1);
  assert.match(letter.text, /^<guild id="m" room="plans">\nYou are ant2,[\s\S]*- ant2 \(you\): The ant\n- bay2: The bay\n[\s\S]*from="bay2">\nbefore\n[\s\S]*from="user" calls-you="yes">\n@ant look\n/);
  assert.deepEqual(rows("select state, read_from, read_to, answer_depth from delivery"), [["sending", 0, 2, 1]]);
  assert.deepEqual(seen(), [0]);
});

test("what was seen moves only with the arrival, and a doubt brings the same messages again", async (context) => {
  const { write, claim, change, arrive, seen, rows } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  assert.deepEqual([rows("select state from delivery"), seen()], [[["unconfirmed"]], [0]]);
  arrive(1, "m");
  assert.deepEqual(seen(), [1]);
  change(1, { kind: "markMissing", mark: "m" });
  assert.deepEqual([rows("select state from delivery"), seen()], [[["unconfirmed"]], [0]]);
  arrive(1, "m");
  assert.deepEqual(seen(), [1]);
});

test("when a mark is lost, the next delivery brings its messages again and says that they may be repeated", async (context) => {
  const start = async () => {
    const opened = await room(context);
    opened.write("@ant one");
    opened.receive(1, "m");
    opened.change(1, { kind: "markMissing", mark: "m" });
    opened.write("@ant two");
    return opened;
  };
  const lost = await start();
  lost.change(1, { kind: "cancelled", by: "user" });
  lost.queue.emptyBox(1);
  assert.match(lost.receive(2, "n"), /maybe-repeated="yes">\n@ant one[\s\S]*calls-you="yes">\n@ant two/);
  const found = await start();
  found.arrive(1, "m");
  found.fail(1, "m");
  const text = found.receive(2, "n");
  assert.ok(!text.includes("@ant one") && !text.includes("repeated"));
  assert.deepEqual(found.rows("select state from delivery"), [["failed"], ["arrived"]]);
});

test("a lost mark doesn't bring back what a newer delivery passed", async (context) => {
  const { path, write, receive, change, seen } = await room(context);
  write("@ant one");
  receive(1, "m");
  write("@ant two");
  writeIn(path, "update session set ended_ms = 2 where id = 1; insert into session (bot, opened_ms) values (1, 3); update member set seen = 2 where bot = 1");
  change(1, { kind: "markMissing", mark: "m" });
  assert.deepEqual(seen(), [2]);
});

test("what another bot or another room received isn't a repetition", async (context) => {
  const { write, rooms, receive, fail, claim } = await room(context);
  rooms.createRoom({ project: 1, name: "other", members: [1] }, 1);
  write("@bay one");
  receive(1, "m", 2);
  fail(1, "m");
  writeInRoom(rooms, 2, "@ant");
  receive(2, "n");
  fail(2, "n");
  write("@ant two");
  assert.match(claim("o")?.text ?? assert.fail(), /^(?![\s\S]*repeated)[\s\S]*@bay one[\s\S]*@ant two/);
});

test("a call that arrives while hc refuses the send goes together with the first one", async (context) => {
  const { write, claim, change, rows } = await room(context);
  write("@ant one");
  claim("m");
  write("@ant two");
  assert.equal(change(1, refusedBy("m"))?.delivery.state, "cancelled");
  assert.deepEqual(rows("select id, message, state, reason from delivery"), [[1, 1, "cancelled", "its message goes with another call of the room"], [2, 2, "waiting", null]]);
  const letter = claim("n");
  assert.equal(letter?.delivery.id, 2);
  assert.match(letter.text, /^(?![\s\S]*repeated)[\s\S]*calls-you="yes">\n@ant one[\s\S]*calls-you="yes">\n@ant two/);
});

test("call again that hc refuses goes with the call that waits, although its message was seen", async (context) => {
  const { write, failed, rooms, claim, change, rows } = await room(context);
  write("@ant one");
  failed(1, "m");
  rooms.callAgain(1, 5);
  claim("n");
  write("@ant two");
  change(2, refusedBy("n"));
  assert.deepEqual(rows("select id, message, state from delivery"), [[1, 1, "failed"], [2, 1, "cancelled"], [3, 2, "waiting"]]);
  assert.match(claim("o")?.text ?? assert.fail(), /calls-you="yes" maybe-repeated="yes">\n@ant one[\s\S]*@ant two/);
  assert.deepEqual(rows("select message, answer_depth from delivery where id = 3"), [[1, 1]]);
});

test("a send that hc refuses after the bot left or the room was removed is cancelled, and the queue goes on", async (context) => {
  for (const [close, reason] of [["removeMember", "the bot left the room"], ["removeRoom", "the room was removed"]] as const) {
    const { write, claim, change, rooms, queue, rows } = await room(context);
    write("@ant one");
    claim("m");
    if (close === "removeMember") rooms.removeMember(1, 1, 3);
    if (close === "removeRoom") rooms.removeRoom(1, 3);
    queue.saveUserMessage({ project: 1, to: [1], text: "direct" }, 4);
    change(1, refusedBy("m"));
    assert.deepEqual(rows("select state, reason, ended_ms from delivery where id = 1"), [["cancelled", reason, 5]]);
    assert.equal(claim("n")?.text, textToSend("direct", { mark: "n", from: "user" }));
  }
});

test("a waiting delivery that has no text for its bot is cancelled, and never stops its queue", async (context) => {
  const { write, writeAs, queue, claim, path, rooms, rows } = await room(context);
  rooms.createRoom({ project: 1, name: "other", members: [1] }, 1);
  writeAs(bot(1), "my own");
  write("@bay");
  queue.saveUserMessage({ project: 1, to: [1], text: "direct" }, 1);
  writeIn(path, "insert into delivery (message, project, bot, room) values (1, 1, 1, 1), (2, 1, 1, 2)");
  assert.equal(claim("m")?.text, textToSend("direct", { mark: "m", from: "user" }));
  assert.deepEqual(rows("select state, reason from delivery where room is not null and bot = 1"), [["cancelled", "its message isn't in the room"], ["cancelled", "its message isn't in the room"]]);
  writeIn(path, "insert into delivery (message, project, bot, room) values (2, 1, 1, 1); insert into mention (message, bot, position, kind, waits) values (2, 1, 1, 'call', 1); delete from member; update delivery set state = 'waiting', session = null, mark = null, sending_ms = null where id = 2");
  assert.equal(claim("n")?.text, textToSend("direct", { mark: "n", from: "user" }));
  assert.deepEqual(rows("select state, reason from delivery where id = 5"), [["cancelled", "the bot left the room"]]);
});

test("a cancelled call takes back only the calls of its bot in its room", async (context) => {
  const { write, rooms, change, claim, rows } = await room(context);
  rooms.createRoom({ project: 1, name: "other", members: [1] }, 1);
  write("@ant @bay one");
  writeInRoom(rooms, 2, "@ant two");
  change(1, { kind: "cancelled", by: "user" });
  assert.deepEqual(rows("select message, bot from mention where waits = 1 order by message"), [[1, 2], [2, 1]]);
  assert.match(claim("m")?.text ?? assert.fail(), /@ant two/);
  assert.match(claim("n", 2)?.text ?? assert.fail(), /@ant @bay one/);
});

test("a send that hc refuses waits again when no other call waits", async (context) => {
  const { write, claim, change, rows } = await room(context);
  write("@ant one");
  claim("m");
  change(1, refusedBy("m"));
  assert.deepEqual(rows("select state, session from delivery"), [["waiting", null]]);
});

test("a send that hc refused repeats nothing", async (context) => {
  const { write, claim, change } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendAnswered", mark: "m", report: { kind: "refused", reason: "notIdle" } });
  assert.doesNotMatch(claim("again", 1, 100_000)?.text ?? assert.fail(), /repeated/);
  change(1, { kind: "sendAnswered", mark: "again", report: { kind: "refused", reason: "notIdle" } });
  change(1, { kind: "cancelled", by: "user" });
  write("@ant two");
  assert.doesNotMatch(claim("n")?.text ?? assert.fail(), /repeated/);
});

test("a mark that appears after the user cancelled also moves what was seen, and it never goes back", async (context) => {
  const { path, write, claim, change, arrive, queue, receive, seen } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  change(1, { kind: "cancelled", by: "user" });
  assert.deepEqual(seen(), [0]);
  arrive(1, "m");
  assert.deepEqual(seen(), [1]);
  writeIn(path, "update member set seen = 0; update mark set arrived_ms = null");
  write("@ant two");
  queue.emptyBox(1);
  assert.match(receive(2, "n"), /@ant one[\s\S]*@ant two/);
  assert.deepEqual(seen(), [2]);
  arrive(1, "m");
  assert.deepEqual(seen(), [2]);
});

test("a call that arrives during a turn makes one new delivery, with only what is new", async (context) => {
  const { write, receive, change, rows } = await room(context);
  write("@ant one");
  receive(1, "m");
  write("@ant two");
  write("@ant three");
  assert.deepEqual(rows("select id, message, state from delivery"), [[1, 1, "arrived"], [2, 2, "waiting"]]);
  change(1, { kind: "terminalEnded", mark: "m", turn: { kind: "failed", reason: null, isTemporary: true } });
  const text = receive(2, "n");
  assert.ok(!text.includes("one") && /two[\s\S]*three/.test(text));
});

const long = (name: string) => `@ant ${name} ${"x".repeat(60_000)}`;

test("an arrival makes a new delivery only for a call to this bot that none has brought", async (context) => {
  const start = async (text: string) => {
    const opened = await room(context);
    opened.write("@ant one");
    opened.write("@ant two");
    opened.claim("m");
    opened.writeAs(bot(3), text);
    return opened;
  };
  const named = await start("@@ant");
  const other = await start("@bay");
  const cancelled = await start("@ant three");
  cancelled.change(2, { kind: "cancelled", by: "user" });
  [named, other, cancelled].forEach(({ arrive }) => arrive(1, "m"));
  assert.deepEqual([named, other, cancelled].map(({ rows }) => rows("select bot, state from delivery")), [[[1, "arrived"]], [[1, "arrived"], [2, "waiting"]], [[1, "arrived"], [1, "cancelled"]]]);
});

test("the calls from before a bot joined again make no delivery when an older one arrives", async (context) => {
  const { write, claim, arrive, rooms, rows, seen } = await room(context);
  write("@ant one");
  claim("m");
  write("@ant two");
  write("@ant three");
  rooms.removeMember(1, 1, 3);
  rooms.addMember(1, 1);
  arrive(1, "m");
  assert.deepEqual([rows("select message, state from delivery"), seen()], [[[1, "arrived"], [2, "cancelled"]], [1]]);
});

test("a doubt goes back only to what was seen before that delivery, and not for another try", async (context) => {
  const { write, writeAs, receive, change, claim, seen } = await room(context);
  write("@ant one");
  receive(1, "m");
  change(1, { kind: "terminalEnded", mark: "m", turn: { kind: "failed", reason: null, isTemporary: true } });
  writeAs(bot(1), "my own words");
  write("@ant two");
  assert.doesNotMatch(receive(2, "n"), /my own words/);
  assert.deepEqual(seen(), [3]);
  change(2, { kind: "turnRead", mark: "n", turn: { kind: "failed", reason: null, isTemporary: true } });
  claim("o", 1, 100_000_000);
  change(2, { kind: "sendDoubted" });
  assert.deepEqual(seen(), [3]);
  change(2, { kind: "markFound", mark: "o" });
  change(2, { kind: "markMissing", mark: "o" });
  assert.deepEqual(seen(), [1]);
});

test("the calls that didn't fit make the next delivery in the claim of the first", async (context) => {
  const { write, claim, arrive, fail, receive, rows, seen } = await room(context);
  write(long("one"));
  write(long("two"));
  claim("m");
  assert.deepEqual(rows("select message, state from delivery"), [[1, "sending"], [2, "waiting"]]);
  arrive(1, "m");
  assert.deepEqual([seen(), rows("select id, message, state, room from delivery")], [[1], [[1, 1, "arrived", 1], [2, 2, "waiting", 1]]]);
  fail(1, "m");
  assert.match(receive(2, "n"), /@ant two/);
  assert.equal(rows("select * from delivery").length, 2);
});

test("a call that didn't fit is cancelled if the bot leaves the room or is removed", async (context) => {
  const start = async () => {
    const opened = await room(context);
    opened.write(long("one"));
    opened.write(long("two"));
    opened.claim("m");
    return opened;
  };
  const left = await start();
  left.rooms.removeMember(1, 1, 3);
  left.arrive(1, "m");
  const closed = await start();
  closed.rooms.removeRoom(1, 3);
  closed.arrive(1, "m");
  const removed = await start();
  removed.change(1, { kind: "sendDoubted" });
  removed.store.removeBot(1, 3);
  removed.arrive(1, "m");
  assert.deepEqual([left, closed, removed].map(({ rows }) => rows("select state from delivery")), [[["arrived"], ["cancelled"]], [["arrived"], ["cancelled"]], [["cancelled"], ["cancelled"]]]);
  assert.deepEqual(left.rows("select * from mention where waits = 1"), []);
});

test("a long call survives a refused send of the one before it", async (context) => {
  const { write, claim, change, arrive, fail, receive, rows } = await room(context);
  write(long("one"));
  claim("m");
  write(long("two"));
  change(1, refusedBy("m"));
  assert.match(claim("n")?.text ?? assert.fail(), /@ant one/);
  arrive(2, "n");
  fail(2, "n");
  assert.match(receive(3, "o"), /calls-you="yes">\n@ant two/);
  assert.deepEqual(rows("select id, message, state from delivery"), [[1, 1, "cancelled"], [2, 1, "failed"], [3, 2, "arrived"]]);
});

test("a cancelled doubt takes back only the calls that it had", async (context) => {
  const { write, claim, change, queue } = await room(context);
  write(long("one"));
  write(long("two"));
  claim("m");
  change(1, { kind: "sendDoubted" });
  change(1, { kind: "cancelled", by: "user" });
  queue.emptyBox(1);
  const text = claim("n")?.text ?? assert.fail();
  assert.match(text, /calls-you="yes">\n@ant two/);
  assert.equal(text.match(/calls-you="yes"/g)?.length, 2);
});

test("a call that the user cancelled comes later only as a message of the room", async (context) => {
  const { write, change, claim } = await room(context);
  write("@ant one");
  change(1, { kind: "cancelled", by: "user" });
  write("@ant two");
  const text = claim("m")?.text ?? assert.fail();
  assert.match(text, /from="user">\n@ant one[\s\S]*calls-you="yes">\n@ant two/);
});

test("call again brings every call of the failed turn", async (context) => {
  const { write, failed, rooms, claim } = await room(context);
  write("@ant one");
  write("@ant two");
  failed(1, "m");
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "called", delivery: 2 });
  assert.match(claim("n")?.text ?? assert.fail(), /calls-you="yes" maybe-repeated="yes">\n@ant one[\s\S]*calls-you="yes" maybe-repeated="yes">\n@ant two/);
});

test("a turn that failed again is called again by the last delivery that carried its calls", async (context) => {
  const { write, failed, rooms, claim, rows } = await room(context);
  write("@ant one");
  write("@ant two");
  failed(1, "m");
  rooms.callAgain(1, 5);
  failed(2, "n");
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "alreadyCalledAgain" });
  assert.equal(rows("select * from delivery").length, 2);
  assert.deepEqual(rooms.callAgain(2, 5), { kind: "called", delivery: 3 });
  assert.match(claim("o")?.text ?? assert.fail(), /calls-you="yes" maybe-repeated="yes">\n@ant one[\s\S]*calls-you="yes" maybe-repeated="yes">\n@ant two/);
});

test("two doubts sent again go together", async (context) => {
  const { write, claim, change, queue } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  assert.deepEqual(change(1, { kind: "sentAgain", isKnown: false })?.resent, { kind: "called", delivery: 2 });
  queue.emptyBox(1);
  claim("n");
  change(2, { kind: "sendDoubted" });
  write("@ant two");
  change(2, { kind: "sentAgain", isKnown: false });
  queue.emptyBox(1);
  assert.match(claim("o")?.text ?? assert.fail(), /calls-you="yes" maybe-repeated="yes">\n@ant one[\s\S]*calls-you="yes">\n@ant two/);
});

test("a call over the limit from before the bot joined again calls it", async (context) => {
  const { write, writeAs, rooms, claim } = await room(context);
  writeAs(bot(2), "@ant old", 3);
  rooms.removeMember(1, 1, 3);
  rooms.addMember(1, 1);
  write("@ant new");
  assert.deepEqual(rooms.callOverLimit(1, 1, 5), { kind: "joinedWaitingCall", delivery: 1 });
  assert.match(claim("m")?.text ?? assert.fail(), /calls-you="yes">\n@ant old[\s\S]*calls-you="yes">\n@ant new/);
});

test("a team restored from a copy doesn't bring back the calls that waited", async (context) => {
  const opened = await room(context);
  opened.write("@ant one");
  await opened.close();
  writeIn(opened.path, "update team set is_copy = 1");
  const team = await openTeam({ rules: deliveryRules, folder: join(opened.path, ".."), now: () => 9 });
  context.after(team.close);
  assert.deepEqual(opened.rows("select waits from mention"), [[0]]);
  assert.deepEqual(opened.rows("select state from delivery"), [["cancelled"]]);
});

test("another try after an error of the model doesn't change what was read, and sends no message of the room", async (context) => {
  const { write, receive, change, claim, rows, seen } = await room(context);
  write("@ant one");
  receive(1, "m");
  change(1, { kind: "turnRead", mark: "m", turn: { kind: "failed", reason: null, isTemporary: true } });
  write("two");
  const letter = claim("n", 1, 100_000_000);
  assert.deepEqual([letter?.text, letter?.delivery.room], [textToSend(goOnText, { mark: "n", from: "app" }), 1]);
  assert.deepEqual([rows("select state, read_to from delivery"), seen()], [[["sending", 1]], [1]]);
});

test("send again in a room keeps the room, once for two clicks", async (context) => {
  const { write, claim, change, receive, queue, rows } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  assert.deepEqual(change(1, { kind: "sentAgain", isKnown: false })?.resent, { kind: "called", delivery: 2 });
  assert.equal(change(1, { kind: "sentAgain", isKnown: false }), null);
  assert.deepEqual(rows("select message, room, state from delivery"), [[1, 1, "cancelled"], [1, 1, "waiting"]]);
  queue.emptyBox(1);
  assert.match(receive(2, "n"), /@ant one/);
});

test("send again joins the call that waits, and says so", async (context) => {
  const { write, claim, change, receive, queue, rows } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  write("@ant two");
  assert.deepEqual(change(1, { kind: "sentAgain", isKnown: false })?.resent, { kind: "joinedWaitingCall", delivery: 2 });
  assert.deepEqual(rows("select message, state from delivery"), [[1, "cancelled"], [2, "waiting"]]);
  queue.emptyBox(1);
  assert.match(receive(2, "n"), /@ant one[\s\S]*@ant two/);
});

test("send again of an older call puts it in the call that waits", async (context) => {
  const { write, failed, rooms, claim, change, receive, queue } = await room(context);
  write("@ant one");
  failed(1, "m");
  rooms.callAgain(1, 5);
  claim("n");
  change(2, { kind: "sendDoubted" });
  write("@ant two");
  assert.deepEqual(change(2, { kind: "sentAgain", isKnown: false })?.resent, { kind: "joinedWaitingCall", delivery: 3 });
  queue.emptyBox(1);
  assert.match(receive(3, "o"), /@ant one[\s\S]*@ant two/);
});

test("send again to a bot that left the room sends nothing, and says so", async (context) => {
  const { write, claim, change, rooms, rows } = await room(context);
  write("@ant one");
  claim("m");
  change(1, { kind: "sendDoubted" });
  rooms.removeMember(1, 1, 3);
  assert.deepEqual(change(1, { kind: "sentAgain", isKnown: false })?.resent, { kind: "notMember" });
  assert.deepEqual(rows("select state from delivery"), [["cancelled"]]);
});

test("send again of a direct message makes a new one outside any room", async (context) => {
  const { queue, claim, change, rows } = await room(context);
  queue.saveUserMessage({ project: 1, to: [1], text: "x" }, 1);
  assert.equal(claim("m")?.delivery.room, null);
  change(1, { kind: "sendDoubted" });
  assert.deepEqual(change(1, { kind: "sentAgain", isKnown: false })?.resent, { kind: "called", delivery: 2 });
  assert.deepEqual(rows("select room, state from delivery"), [[null, "cancelled"], [null, "waiting"]]);
});

test("call again after a failed turn makes one delivery for two clicks, with the message that called", async (context) => {
  const { write, failed, rooms, receive, change, rows } = await room(context);
  write("@ant one");
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "turnNotFailed" });
  failed(1, "m");
  write("two");
  assert.deepEqual([rooms.callAgain(1, 5), rooms.callAgain(1, 5), rooms.callAgain(9, 5)], [{ kind: "called", delivery: 2 }, { kind: "alreadyCalledAgain" }, { kind: "notFound" }]);
  assert.match(receive(2, "n"), /calls-you="yes" maybe-repeated="yes">\n@ant one[\s\S]*from="user">\ntwo/);
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "alreadyCalledAgain" });
  change(2, { kind: "turnRead", mark: "n", turn: { kind: "stopped" } });
  assert.deepEqual(rooms.callAgain(2, 5), { kind: "called", delivery: 3 });
  assert.deepEqual(rows("select message, answer_depth from delivery where id < 3"), [[1, 1], [1, 1]]);
});

test("call again is refused when the message was answered later, or when the bot left the room", async (context) => {
  const { write, failed, rooms, path, queue, claim } = await room(context);
  write("@ant one");
  failed(1, "m");
  rooms.callAgain(1, 5);
  claim("n");
  writeIn(path, "update delivery set state = 'finished', ended_ms = 1 where id = 2");
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "alreadyCalledAgain" });
  rooms.removeMember(1, 1, 3);
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "notMember" });
  queue.saveUserMessage({ project: 1, to: [1], text: "x" }, 1);
  assert.deepEqual(rooms.callAgain(3, 5), { kind: "notFound" });
});

test("call again waits for another call of the bot in the room, which would bring the same messages", async (context) => {
  const { write, claim, arrive, fail, rooms } = await room(context);
  write("@ant one");
  claim("m");
  arrive(1, "m");
  write("@ant two");
  fail(1, "m");
  assert.deepEqual(rooms.callAgain(1, 5), { kind: "anotherCallOpen" });
});

test("a repeated request saves one message, with the same answer, also after the room is removed and the app starts again", async (context) => {
  const { rooms, rows, writeAs, close, path } = await room(context);
  const message = { room: 1, text: "go on @bay @ant, not @@cod", request, expected: [1, 2] };
  const saved = { kind: "saved", message: 1, bots: [2, 1] };
  assert.deepEqual([rooms.saveMessage(message, 2), rooms.saveMessage(message, 3)], [saved, saved]);
  rooms.createRoom({ project: 1, name: "other", members: [1, 2] }, 1);
  assert.deepEqual([rooms.saveMessage({ ...message, text: "go on @ant @bay" }, 3), rooms.saveMessage({ ...message, room: 2 }, 3)], [{ kind: "requestReused" }, { kind: "requestReused" }]);
  writeAs(bot(3), "x");
  rooms.removeMember(1, 1, 3);
  assert.deepEqual(rooms.saveMessage(message, 4), saved);
  rooms.removeRoom(1, 4);
  await close();
  const reopened = await openTeam({ rules: deliveryRules, folder: dirname(path), now: () => 5 });
  assert.deepEqual(reopened.rooms.saveMessage({ ...message, expected: [] }, 5), saved);
  await reopened.close();
  assert.deepEqual([rows("select id, created_ms from message where author = 'user'"), rows("select bot from delivery order by id")], [[[1, 2]], [[2], [1]]]);
});

test("a message is refused when its bots changed since the page asked, and goes with the same request after that", async (context) => {
  const { rooms, rows, writeAs } = await room(context);
  writeAs(bot(1), "a");
  const { bots } = rooms.callsIn(1, "go on") ?? assert.fail();
  assert.deepEqual(bots, [1]);
  writeAs(bot(2), "b");
  const send = (expected: readonly number[], text = "go on") => rooms.saveMessage({ room: 1, text, request, expected }, 2);
  assert.deepEqual(send(bots), { kind: "callsChanged", calls: { bots: [2], absent: null } });
  assert.deepEqual([send([]).kind, send([1, 2]).kind, send([1], "@ant @bay").kind], ["callsChanged", "callsChanged", "callsChanged"]);
  rooms.removeMember(1, 2, 3);
  assert.deepEqual(send([2]), { kind: "callsChanged", calls: { bots: [], absent: { name: "bay", because: "left" } } });
  assert.equal(rows("select * from message").length + rows("select * from delivery").length, 2);
  assert.deepEqual(send([]), { kind: "saved", message: 3, bots: [] });
  assert.equal(rooms.callsIn(9, "x"), null);
});

test("a call over the limit is saved, and the user can make it once", async (context) => {
  const { writeAs, rooms, receive, rows } = await room(context);
  writeAs(bot(2), "@ant and @@cod", 3);
  assert.deepEqual([rows("select bot, kind from mention"), rows("select * from delivery")], [[[1, "over the limit"], [3, "name"]], []]);
  assert.deepEqual([rooms.callOverLimit(1, 3, 5), rooms.callOverLimit(9, 1, 5)], [{ kind: "notFound" }, { kind: "notFound" }]);
  assert.deepEqual([rooms.callOverLimit(1, 1, 5), rooms.callOverLimit(1, 1, 5)], [{ kind: "called", delivery: 1 }, { kind: "alreadyCalled" }]);
  assert.match(receive(1, "m"), /calls-you="yes">\n@ant and/);
  assert.deepEqual(rows("select answer_depth from delivery"), [[4]]);
});

test("a call over the limit joins the one that waits, also after its message was read", async (context) => {
  const { write, writeAs, rooms, claim, arrive, fail } = await room(context);
  writeAs(bot(2), "@ant old", 3);
  write("@ant one");
  assert.deepEqual(rooms.callOverLimit(1, 1, 5), { kind: "joinedWaitingCall", delivery: 1 });
  writeAs(bot(2), "@ant seen", 3);
  claim("m");
  assert.deepEqual(rooms.callOverLimit(3, 1, 5), { kind: "called", delivery: 2 });
  arrive(1, "m");
  write("@ant two");
  fail(1, "m");
  assert.match(claim("n")?.text ?? assert.fail(), /calls-you="yes" maybe-repeated="yes">\n@ant seen[\s\S]*calls-you="yes">\n@ant two/);
  writeAs(bot(2), "@ant last", 3);
  rooms.removeMember(1, 1, 3);
  assert.deepEqual(rooms.callOverLimit(5, 1, 5), { kind: "notMember" });
});

test("a room that is removed, a bot that leaves and a removed bot cancel the calls that wait, with the reason", async (context) => {
  const { write, rooms, store, queue, rows } = await room(context);
  queue.saveUserMessage({ project: 1, to: [1, 2], text: "x" }, 1);
  write("@everyone");
  assert.deepEqual([rooms.removeMember(1, 1, 3), rooms.removeMember(1, 1, 3)], ["removed", "notFound"]);
  assert.equal(store.removeBot(3, 3), "removed");
  assert.deepEqual(rooms.rooms(1)[0]?.members, [{ bot: 2, name: "bay" }]);
  assert.deepEqual([rooms.removeRoom(1, 3), rooms.removeRoom(1, 3)], ["removed", "notFound"]);
  assert.deepEqual(rows("select bot, room, state, reason from delivery"), [[1, null, "waiting", null], [2, null, "waiting", null], [1, 1, "cancelled", "the bot left the room"], [2, 1, "cancelled", "the room was removed"], [3, 1, "cancelled", "bot removed"]]);
  assert.deepEqual([write("x"), rooms.addMember(1, 1), rooms.renameRoom(1, "x"), rooms.rooms(1)], [{ kind: "roomNotFound" }, "roomNotFound", "notFound", []]);
  assert.equal(rooms.createRoom({ project: 1, name: "plans", members: [] }, 4).kind, "created");
});

test("a removed room touches only its own calls, and its open turns go on", async (context) => {
  const { write, claim, rooms, rows } = await room(context);
  rooms.createRoom({ project: 1, name: "other", members: [2] }, 1);
  writeInRoom(rooms, 2, "@bay");
  write("@ant @bay");
  claim("m");
  rooms.removeRoom(1, 3);
  assert.deepEqual(rows("select room, state from delivery"), [[2, "waiting"], [1, "sending"], [1, "cancelled"]]);
});

test("a bot that joins, or joins again, gets the newest 30 messages, and its old calls stay old", async (context) => {
  const { write, writeAs, rooms, receive, rows, seen } = await room(context);
  assert.deepEqual([rooms.addMember(1, 1), rooms.addMember(1, 4), rooms.addMember(9, 1)], ["alreadyMember", "botNotFound", "roomNotFound"]);
  write("@ant old");
  rooms.removeMember(1, 1, 3);
  Array.from({ length: 199 }, () => writeAs(bot(2), "x"));
  assert.equal(rooms.addMember(1, 1), "added");
  assert.deepEqual(rooms.rooms(1)[0]?.members.at(-1), { bot: 1, name: "ant" });
  write("@ant new");
  const text = receive(2, "m");
  assert.equal(text.match(/^x$/gm)?.length, 30);
  assert.match(text, /You have just joined this room\. 169 older messages/);
  assert.match(text, /from="user">\n@ant old/);
  assert.match(text, /calls-you="yes">\n@ant new/);
  assert.deepEqual([seen(), rows("select count(*) from delivery")], [[201], [[2]]]);
});

test("a second call after joining doesn't say again that the bot has just joined", async (context) => {
  const { write, rooms, receive, change } = await room(context, [2]);
  write("a");
  rooms.addMember(1, 1);
  write("@ant one");
  assert.match(receive(1, "m"), /just joined/);
  change(1, { kind: "terminalEnded", mark: "m", turn: { kind: "failed", reason: null, isTemporary: true } });
  write("@ant two");
  assert.doesNotMatch(receive(2, "n"), /just joined/);
});

test("a bot that wrote in a room gets no direct notice about its calls", async (context) => {
  const { writeAs, rooms, store, rows } = await room(context);
  writeAs(bot(2), "@ant");
  store.saveMessage({ session: 2, to: ["ant"], text: "x" }, 1);
  rooms.removeRoom(1, 3);
  assert.deepEqual(rows("select * from notice"), []);
  store.removeBot(1, 3);
  assert.equal(rows("select * from notice").length, 1);
});

test("the list of messages of a bot has only the direct ones, and it can't cancel a call in a room", async (context) => {
  const { writeAs, store, rows } = await room(context);
  writeAs(bot(2), "@ant");
  store.saveMessage({ session: 2, to: ["ant"], text: "x" }, 1);
  assert.deepEqual(store.messagesOf(2, 9).map(({ id }) => id), [2]);
  assert.deepEqual(store.cancelMessage(2, 1, 3), { kind: "notFound" });
  assert.deepEqual(rows("select state from delivery"), [["waiting"], ["waiting"]]);
});

test("a message of the user in a room releases the pairs of the bots that it calls", async (context) => {
  const { write, path, rows } = await room(context);
  writeIn(path, "insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, 1), (2, 3, 1)");
  write("@ant, not @@cod");
  assert.deepEqual(rows("select first_bot, released_ms from pair_hold"), [[1, 2], [2, null]]);
});

test("the database refuses a second delivery of a direct message that failed, and accepts it in a room", async (context) => {
  const { queue, write, path, rows } = await room(context);
  queue.saveUserMessage({ project: 1, to: [1], text: "x" }, 1);
  write("@bay");
  const end = (id: number, state: string) => writeIn(path, `insert or ignore into mark (text, delivery, kind, sending_ms) values ('m${id}', ${id}, 'message', 1); update delivery set state = '${state}', session = bot, mark = 'm${id}', sending_ms = 1, ended_ms = 1 where id = ${id}`);
  const again = (id: number) => writeIn(path, `insert into delivery (message, project, bot, room) select message, project, bot, room from delivery where id = ${id}`);
  ["finished", "failed", "interrupted"].forEach((state) => {
    end(1, state);
    assert.throws(() => again(1), /UNIQUE/, state);
  });
  end(2, "finished");
  assert.throws(() => again(2), /UNIQUE/);
  end(2, "failed");
  again(2);
  assert.throws(() => again(2), /UNIQUE/);
  write("no name");
  assert.throws(() => writeIn(path, "insert into delivery (message, project, bot, room) values (3, 1, 2, 1)"), /UNIQUE/);
  assert.equal(rows("select * from delivery").length, 3);
});

test("the migration of the rooms keeps each message, answer and notice, and every state of a delivery", () => {
  const database = new DatabaseSync(":memory:");
  const migrations = readMigrations();
  const number = migrations.findIndex(({ sql }) => sql.includes("create table room"));
  migrations.slice(0, number).forEach((migration) => migrate(database, migration));
  database.exec("insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'droid', '/a', 1)");
  ["waiting", "sending", "arrived", "unconfirmed", "finished", "failed", "interrupted", "cancelled"].forEach((state, index) => {
    const id = index + 1;
    database.exec(`insert into session (bot, opened_ms, ended_ms) values (1, 1, 2); insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'x', ${id}); insert into delivery (message, project, bot) values (${id}, 1, 1)`);
    if (state === "waiting") return;
    database.exec(`insert into mark (text, delivery, kind, sending_ms) values ('m${id}', ${id}, 'message', 3); update delivery set state = '${state}', session = ${id}, mark = 'm${id}', sending_ms = 3, ended_ms = ${index > 3 ? 5 : null} where id = ${id}`);
  });
  database.exec("insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'answer', 1); insert into message (project, author, text, created_ms) values (1, 'app', 'notice', 1); update delivery set answer = 9 where id = 5; insert into notice (delivery, kind, message) values (6, 'failed', 10)");
  const tables = ["message", "delivery", "mark", "notice"];
  const before = tables.map((table) => database.prepare(`select * from ${table}`).all());
  migrations.slice(number).forEach((migration) => migrate(database, migration));
  assert.deepEqual(tables.map((table, index) => database.prepare(`select ${Object.keys(before[index]?.[0] ?? {}).join(", ")} from ${table}`).all()), before);
  assert.throws(() => database.exec("delete from message where id = 9"), /FOREIGN KEY/);
  assert.throws(() => database.exec("delete from message where id = 10"), /FOREIGN KEY/);
  assert.equal(database.prepare("insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1)").run().lastInsertRowid, 11);
  database.exec("insert into room (project, name, created_ms) values (1, 'r', 1); insert into project (name, card_prefix) values ('two', 'TWO')");
  assert.throws(() => database.exec("insert into message (project, author, text, created_ms, room) values (2, 'user', 'x', 1, 1)"), /FOREIGN KEY/);
  database.close();
});
