import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createQuotes } from "../server/adapters/sqlite/quotes.ts";
import { createRoomQueue } from "../server/adapters/sqlite/room-queue.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { answerOf } from "../server/core/team/room-answers.ts";
import { turnMilliseconds } from "../server/core/team/room-turns.ts";
import type { Turn } from "../server/core/team/turn.ts";
import { writeInRoom } from "./room-messages.ts";
import { createMessageImages } from "../server/adapters/sqlite/message-images.ts";
import { rowsIn, temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

const start = 1_000_000;
const kinds = (texts: readonly string[]) => texts.map((text) => answerOf(text)).map((given) => (given.kind === "posted" ? given.text : given.because.kind));

async function room(context: TestContext) {
  const place = temporaryFolder(context);
  const { store, sessions, queue, rooms, roomTurns, close } = await openTeam({ rules: deliveryRules, folder: join(place, "team"), now: () => 1 });
  context.after(close);
  store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay", "cod"].forEach((name, index) => {
    mkdirSync(join(place, name));
    store.createBot({ project: 1, name, agent: "droid", folder: join(place, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  const path = join(place, "team", "team.db");
  const clock = { now: start };
  let marks = 0;
  const change = (delivery: number, event: DeliveryEvent) => queue.change(delivery, (saved, now) => afterEvent(saved, event, now), clock.now);
  const claim = (bot: number) => queue.claim(bot, (line) => chooseDelivery(line, { session: bot, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, `m${(marks += 1)}`, clock.now), clock.now);
  const receive = (bot: number) => {
    const letter = claim(bot) ?? assert.fail(`Nothing was claimed for ${bot}`);
    const { id, marks: sent } = letter.delivery;
    const mark = sent.at(-1)?.text ?? assert.fail();
    change(id, { kind: "markFound", mark });
    return { id, mark, text: letter.text };
  };
  const end = ({ id, mark }: { readonly id: number; readonly mark: string }, turn: Turn) => change(id, { kind: "turnRead", mark, turn });
  const rows = (sql: string) => rowsIn(path, sql) as readonly (readonly unknown[])[];
  return {
    path, store, sessions, queue, rooms, roomTurns, clock, claim, change, receive, end, rows,
    answer: (bot: number, text: string) => {
      const received = receive(bot);
      end(received, { kind: "finished", answer: text });
      return received;
    },
    write: (text: string) => writeInRoom(rooms, 1, text, clock.now),
    writeAs: (bot: number, text: string, depth = 1) => withDatabase(path, (database) => createRoomQueue(database, deliveryRules.rooms, createQuotes(database, deliveryRules), createMessageImages(database, path)).post({ room: 1, author: { kind: "bot", bot }, text, depth }, clock.now)),
    said: () => rows("select author, author_bot, text, depth from message where room is not null order by id"),
    ending: (delivery: number) => rows(`select state, reason, answer from delivery where id = ${delivery}`)[0],
  };
}

test("an answer is posted in the room once, and calls the bots that it names", async (context) => {
  const { write, answer, end, said, rows, ending } = await room(context);
  write("@ant go");
  const received = answer(1, "Done, @bay look");
  assert.deepEqual(said(), [["user", null, "@ant go", 0], ["bot", 1, "Done, @bay look", 1]]);
  assert.deepEqual(ending(received.id), ["finished", null, 2]);
  assert.deepEqual(rows("select bot, state from delivery where id > 1"), [[2, "waiting"]]);
  end(received, { kind: "finished", answer: "Done, @bay look" });
  assert.equal(said().length, 2);
});

test("only PASS as the whole answer passes the turn", () => {
  assert.deepEqual(kinds(["PASS", "PASS.", "\n PASS \n"]), ["passedTurn", "passedTurn", "passedTurn"]);
  const posted = ["pass", "Pass.", "PASS!", "PASS..", "PASS, nothing", "It will PASS", "**PASS**"];
  assert.deepEqual(kinds(posted), posted);
  assert.deepEqual(kinds(["", " \n"]), ["emptyAnswer", "emptyAnswer"]);
});

test("PASS and an empty answer post nothing, end the delivery with the reason and give the turn", async (context) => {
  const { write, answer, claim, said, ending } = await room(context);
  write("@ant @bay @cod");
  assert.equal(claim(2), null);
  assert.deepEqual(ending(answer(1, "PASS").id), ["finished", "the bot passed", null]);
  assert.deepEqual(ending(answer(2, "").id), ["finished", "the bot ended its turn without an answer", null]);
  assert.equal(said().length, 1);
  assert.ok(claim(3));
});

for (const [name, text, problem] of [["is too long", "x".repeat(100_001), /100001 bytes/], ["has a control character", "a\u0007b", /control character/]] as const) {
  test(`an answer that ${name} ends the delivery, and the room and the bot that called know it`, async (context) => {
    const { writeAs, answer, said, ending, rows } = await room(context);
    writeAs(2, "@ant help");
    const { id } = answer(1, text);
    assert.deepEqual(ending(id), ["finished", "the room didn't accept its answer", null]);
    assert.match(String(rows(`select reason_detail from delivery where id = ${id}`)[0]?.[0]), problem);
    const [, notice] = said();
    assert.equal(notice?.[0], "app");
    assert.match(String(notice?.[2]), problem);
    assert.deepEqual(rows("select delivery.bot, delivery.room, message.author, message.text from delivery join message on message.id = delivery.message where delivery.id > 1"), [[2, null, "app", notice?.[2]]]);
  });
}

test("the answer of a bot that left, or of a room that was removed, isn't posted", async (context) => {
  for (const [leave, reason] of [["member", "it left the room"], ["room", "the room was removed"]] as const) {
    const { write, receive, end, rooms, said, ending } = await room(context);
    write("@ant go");
    const received = receive(1);
    if (leave === "member") rooms.removeMember(1, 1, 5);
    if (leave === "room") rooms.removeRoom(1, 5);
    end(received, { kind: "finished", answer: "Done @bay" });
    assert.equal(said().length, 1);
    const [state, because, message] = ending(received.id) ?? [];
    assert.deepEqual([state, message], ["finished", null]);
    assert.ok(because, reason);
  }
});

test("a stopped turn posts nothing and says why", async (context) => {
  const { write, receive, end, said, ending } = await room(context);
  write("@ant go");
  const received = receive(1);
  end(received, { kind: "stopped" });
  assert.equal(said().length, 1);
  assert.equal(ending(received.id)?.[0], "interrupted");
  assert.ok(ending(received.id)?.[1]);
});

test("the answer to calls that came together is one deeper than the deepest", async (context) => {
  const { write, writeAs, answer, said } = await room(context);
  writeAs(2, "@ant one", 2);
  write("@ant two");
  answer(1, "Done");
  assert.equal(said().at(-1)?.[3], 3);
});

test("the turn lost by a bot is saved, also without a message to send, and its late answer enters the room", async (context) => {
  const { write, receive, end, claim, clock, rows, said } = await room(context);
  write("@ant @bay @cod");
  const late = receive(1);
  assert.equal(claim(2), null);
  clock.now += turnMilliseconds;
  assert.equal(claim(3), null);
  assert.deepEqual(rows("select bot, passed_ms from mention order by position"), [[1, clock.now], [2, null], [3, null]]);
  const second = receive(2);
  end(late, { kind: "finished", answer: "Late" });
  assert.equal(said().at(-1)?.[2], "Late");
  assert.equal(claim(3), null);
  end(second, { kind: "finished", answer: "Second" });
  assert.ok(claim(3));
});

test("a bot that loses the turn and goes in the same moment still answers alone", async (context) => {
  const { write, receive, end, claim, clock, rows, queue } = await room(context);
  write("@ant");
  queue.claim(1, (line) => chooseDelivery(line, { session: 1, isReady: false, hasTypedText: false, terminal: null, status: "idle" }, "none", clock.now), clock.now);
  clock.now += turnMilliseconds;
  const late = receive(1);
  assert.deepEqual(rows("select passed_ms from mention"), [[clock.now]]);
  clock.now += 1;
  write("@bay");
  assert.equal(claim(2), null);
  end(late, { kind: "finished", answer: "PASS" });
  assert.ok(claim(2));
});

test("the time of a turn begins at the first use, doesn't run in a pause and begins again at its end", async (context) => {
  const { write, claim, queue, clock, rows } = await room(context);
  const since = () => rows("select counting_since_ms from team")[0]?.[0];
  write("@ant @bay");
  queue.pause(clock.now);
  queue.endPause(clock.now);
  assert.equal(since(), null);
  clock.now += 9 * turnMilliseconds;
  assert.equal(claim(2), null);
  assert.equal(since(), clock.now);
  const first = clock.now;
  queue.endPause(clock.now + 1);
  assert.equal(since(), first);
  queue.pause(clock.now);
  clock.now += 9 * turnMilliseconds;
  assert.equal(claim(2), null);
  queue.endPause(clock.now);
  assert.equal(since(), clock.now);
  assert.equal(claim(2), null);
  clock.now += turnMilliseconds;
  assert.ok(claim(2));
});

test("call again and a call over the limit take their place at the end of the line", async (context) => {
  const { write, writeAs, receive, change, claim, rooms, clock, rows } = await room(context);
  write("@ant @bay");
  const { id, mark } = receive(1);
  change(id, { kind: "terminalEnded", mark, turn: { kind: "failed", reason: "Example", isTemporary: false } });
  clock.now += 10;
  assert.equal(rooms.callAgain(id, clock.now).kind, "called");
  assert.deepEqual(rows("select made_ms, passed_ms from mention where bot = 1"), [[clock.now, null]]);
  assert.equal(claim(1), null);
  const { message } = writeAs(1, "@cod", 3);
  clock.now += 10;
  assert.equal(rooms.callOverLimit(message, 3, clock.now).kind, "called");
  assert.deepEqual(rows("select made_ms from mention where bot = 3"), [[clock.now]]);
});

test("a delivery counts in the pair of each bot that called, and is held only when all of them are", async (context) => {
  const { path, write, writeAs, claim, answer, clock, queue, rows } = await room(context);
  const hold = (other: number) => writeIn(path, `insert into pair_hold (first_bot, second_bot, held_ms) values (1, ${other}, 1)`);
  writeAs(2, "@ant one");
  writeAs(3, "@ant two");
  answer(1, "PASS");
  writeAs(2, "@ant three");
  writeAs(3, "@ant four");
  assert.deepEqual([...queue.line(1, clock.now).pairs].map(([bot, { sentAtMilliseconds }]) => [bot, sentAtMilliseconds.length]), [[2, 1], [3, 1]]);
  hold(2);
  hold(3);
  assert.equal(claim(1), null);
  write("@ant five");
  assert.ok(rows("select 1 from pair_hold where released_ms is not null").length);
  assert.ok(claim(1));
});

for (const held of [2, 3]) {
  test(`one free pair among the calls lets the delivery go, with the pair of ${held} held`, async (context) => {
    const { path, writeAs, claim } = await room(context);
    writeAs(2, "@ant one");
    writeAs(3, "@ant two");
    writeIn(path, `insert into pair_hold (first_bot, second_bot, held_ms) values (1, ${held}, 1)`);
    assert.ok(claim(1));
  });
}

test("a delivery that already finished never posts again", async (context) => {
  const { write, answer, queue, said, clock } = await room(context);
  write("@ant go");
  const { id } = answer(1, "Done");
  queue.change(id, (delivery) => ({ delivery, answer: "Done", holds: null, sendsAgain: false, arrivedLate: false, notice: null }), clock.now);
  assert.equal(said().length, 2);
});

test("a lost turn is forgotten when the user calls the bot again", async (context) => {
  const { write, receive, change, claim, rooms, clock, rows } = await room(context);
  write("@ant @bay");
  const { id, mark } = receive(1);
  clock.now += turnMilliseconds;
  assert.ok(claim(2));
  change(id, { kind: "terminalEnded", mark, turn: { kind: "failed", reason: "Example", isTemporary: false } });
  const passed = () => rows("select passed_ms from mention where bot = 1");
  assert.deepEqual(passed(), [[clock.now]]);
  rooms.callAgain(id, clock.now);
  assert.deepEqual(passed(), [[null]]);
});

test("a bot that waits for its turn in a room still gets its direct messages", async (context) => {
  const { write, claim, store, clock } = await room(context);
  write("@bay @ant");
  assert.equal(claim(1), null);
  store.saveMessage({ session: 2, to: ["ant"], text: "direct" }, clock.now);
  assert.equal(claim(1)?.delivery.room, null);
});

test("only a sent delivery ends a turn, and one lost while answering doesn't end another", async (context) => {
  const { write, receive, end, claim, change, roomTurns, clock } = await room(context);
  const line = () => roomTurns.roomLines()[0] ?? assert.fail();
  write("@ant @bay @cod");
  change(2, { kind: "cancelled", by: "user" });
  assert.equal(line().lastEndAtMilliseconds, null);
  const late = receive(1);
  clock.now += turnMilliseconds;
  assert.ok(claim(3));
  clock.now += 5;
  end(late, { kind: "finished", answer: "Late" });
  assert.deepEqual([line().lastEndAtMilliseconds, line().lastLateTurn, line().lastPassAtMilliseconds], [null, null, clock.now - 5]);
});
