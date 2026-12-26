import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createDeliveries } from "../server/adapters/sqlite/deliveries.ts";
import { migrate, readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Change, Delivery } from "../server/core/ports/deliveries.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules, type Seen } from "../server/core/team/queue.ts";
import type { Turn } from "../server/core/team/turn.ts";
import { rowsIn, temporaryFolder, withDatabase, writeIn } from "./team-folders.ts";

const minute = 60 * 1000;
const hour = 60 * minute;
const seen: Seen = { session: 1, isReady: true, hasTypedText: false, terminal: null, status: "idle" };
const failure = (isTemporary: boolean | "unknown"): Turn => ({ kind: "failed", reason: "Example", isTemporary });
const program = fileURLToPath(new URL("fakes/queue-writer.ts", import.meta.url));

async function team(context: TestContext) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const opened = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  let closing: Promise<void> | null = null;
  const close = () => (closing ??= opened.close());
  context.after(close);
  const { store, sessions, queue } = opened;
  store.createProject({ name: "one", cardPrefix: "ONE" });
  ["ant", "bay", "cedar"].forEach((name, index) => {
    mkdirSync(join(place, name));
    store.createBot({ project: 1, name, agent: "droid", folder: join(place, name), description: "", reusesFolder: false }, 1);
    sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  const path = join(folder, "team.db");
  const change = (delivery: number, event: DeliveryEvent, now = 1): Change | null => queue.change(delivery, (saved, time) => afterEvent(saved, event, time), now);
  const claim = (mark: string, now = 1, looks: Partial<Seen> = {}, bot = 1) => queue.claim(bot, (line) => chooseDelivery(line, { ...seen, session: bot, ...looks }, mark, now), now);
  return {
    folder, path, store, sessions, queue, change, claim, close,
    rows: (sql: string) => rowsIn(path, sql),
    fromUser: (text = "hello", now = 1, to = [1]) => queue.saveUserMessage({ project: 1, to, text }, now),
    fromBot: (from: number, to: string, now = 1) => store.saveMessage({ session: from, to: [to], text: "hello" }, now),
    read: (delivery: number): Delivery => {
      let saved: Delivery | null = null;
      queue.change(delivery, (found) => {
        saved = found;
        return null;
      }, 1);
      return saved ?? assert.fail(`There is no delivery ${delivery}`);
    },
    arrive: (delivery: number, mark: string, now = 1) => change(delivery, { kind: "markFound", mark }, now),
    end: (delivery: number, mark: string, turn: Turn, now = 1) => change(delivery, { kind: "turnRead", mark, turn }, now),
  };
}

test("a claim saves the sending, the session and the mark, and gives the text with its author", async (context) => {
  const { fromUser, fromBot, claim, rows, read } = await team(context);
  fromBot(2, "ant");
  fromUser("from the user");
  const letter = claim("m", 5);
  assert.deepEqual([letter?.message, letter?.text], [2, '<guild id="m" from="user">\nfrom the user\n</guild>']);
  assert.deepEqual(rows("select id, state, session, mark, sending_ms from delivery"), [[1, "waiting", null, null, null], [2, "sending", 1, "m", 5]]);
  assert.deepEqual(rows("select * from mark"), [["m", 2, "message", 5, null, 0, null, null, null, null, null, null, null, null, null, null, null, null]]);
  assert.deepEqual(read(2), letter?.delivery);
  assert.equal(claim("n", 5), null);
});

test("the name of the bot that wrote goes with its text", async (context) => {
  const { fromBot, claim } = await team(context);
  fromBot(2, "ant");
  assert.equal(claim("m")?.text, '<guild id="m" from="bay">\nhello\n</guild>');
});

test("nothing leaves if the session changed, is held or is closed, or if the team or the bot stopped", async (context) => {
  const { fromUser, claim, sessions, queue, path } = await team(context);
  fromUser();
  assert.equal(claim("m", 1, { session: 2 }), null);
  assert.equal(claim("m", 1, { isReady: false }), null);
  assert.equal(claim("m", 1, { status: "working" }), null);
  queue.pause(1);
  assert.equal(claim("m"), null);
  queue.endPause(1);
  writeIn(path, "update session set held = 'stopped' where id = 1");
  assert.equal(claim("m"), null);
  queue.emptyBox(1);
  sessions.turnOff(1, null, 1);
  assert.equal(claim("m"), null);
  writeIn(path, "update bot set is_on = 1, removing_ms = 1 where id = 1");
  assert.equal(claim("m"), null);
  writeIn(path, "update bot set removing_ms = null");
  sessions.end(1, 1, null);
  assert.equal(claim("m"), null);
  const next = sessions.begin(1, "other", 1);
  assert.equal(claim("m", 1, { session: 1 }), null);
  assert.equal(claim("m", 1, { session: next })?.delivery.session, next);
});

test("each change comes back from the disk as the rule left it", async (context) => {
  const { fromUser, claim, change, arrive, end, read } = await team(context);
  fromUser();
  claim("one");
  const steps: readonly (() => Change | null)[] = [
    () => change(1, { kind: "sendAnswered", mark: "one", report: { kind: "refused", reason: "notIdle" } }, 2),
    () => (claim("two", 6000), arrive(1, "two", 6001)),
    () => end(1, "two", failure("unknown"), 7000),
    () => (claim("three", 67_000), change(1, { kind: "sendAnswered", mark: "three", report: { kind: "refused", reason: "blocked" } }, 67_001)),
    () => (claim("four", 80_000), arrive(1, "four", 80_001)),
    () => end(1, "four", failure(false), 81_000),
    () => (claim("five", 400_000), arrive(1, "five", 400_001)),
    () => change(1, { kind: "markMissing", mark: "five" }, 400_002),
  ];
  steps.forEach((step, index) => {
    const left = step()?.delivery;
    assert.deepEqual(read(1), left, String(index));
  });
  assert.deepEqual(read(1).marks.map(({ text, kind }) => [text, kind]), [["two", "message"], ["four", "goOn"], ["five", "goOn"]]);
  assert.deepEqual(read(1).retries, { tries: 2, nextAtMilliseconds: null, permanentFailures: 1, unknownSinceMilliseconds: 7000 });
});

test("a refused mark stays in the database, and doesn't count as the last one after the clock goes back", async (context) => {
  const { fromUser, claim, change, arrive, end, read, rows } = await team(context);
  fromUser();
  claim("one", hour);
  change(1, { kind: "sendAnswered", mark: "one", report: { kind: "refused", reason: "notIdle" } }, hour);
  [["two", 2 * hour], ["three", 3 * hour], ["four", 4 * hour]].forEach(([mark, now]) => {
    claim(String(mark), Number(now));
    arrive(1, String(mark), Number(now));
    end(1, String(mark), failure(true), mark === "four" ? 1 : Number(now));
  });
  claim("five", 1 + 20 * minute);
  arrive(1, "five");
  end(1, "five", failure(true), 1);
  claim("six", 5 * hour);
  change(1, { kind: "sendAnswered", mark: "six", report: { kind: "refused", reason: "notIdle" } }, 5 * hour);
  assert.deepEqual(read(1).marks.map(({ text }) => text), ["two", "three", "four", "five"]);
  assert.deepEqual(rows("select text from mark where refused_ms is not null order by text"), [["one"], ["six"]]);
});

test("only the marks given later to the same bot are later, also of a try that was refused and of a message sent again", async (context) => {
  const { fromUser, claim, change, arrive, end, queue, rows } = await team(context);
  const finish = (delivery: number, mark: string, now: number) => {
    arrive(delivery, mark, now);
    end(delivery, mark, { kind: "finished", answer: "" }, now);
  };
  fromUser();
  claim("older", hour);
  finish(1, "older", hour);
  fromUser("one", 2 * hour);
  claim("one", 2 * hour);
  finish(2, "one", 2 * hour);
  fromUser("one", 3 * hour);
  claim("refused", 3 * hour);
  change(3, { kind: "sendAnswered", mark: "refused", report: { kind: "refused", reason: "notIdle" } }, 3 * hour);
  claim("again", 4 * hour);
  assert.deepEqual(rows("select text from mark order by sending_ms").flat(), ["older", "one", "refused", "again"]);
  const all = ["unknown", "older", "one", "refused", "again"];
  const later = (bot: number, mark: string) => queue.laterMarks(bot, mark, all).toSorted();
  assert.deepEqual(later(1, "one"), ["again", "refused"]);
  assert.deepEqual(later(1, "again"), []);
  assert.deepEqual(queue.laterMarks(1, "one", ["older", "again"]), ["again"], "only the ones that were asked");
  assert.deepEqual(later(2, "one"), [], "of another bot");
  assert.deepEqual(later(1, "unknown"), ["again", "older", "one", "refused"], "without the time of the turn, the order isn't known");
});

test("a doubt of a terminal that ended doesn't stop the next one", async (context) => {
  const { fromUser, claim, change, sessions, queue } = await team(context);
  fromUser();
  fromUser();
  claim("one");
  change(1, { kind: "sendDoubted" });
  assert.equal(claim("two"), null);
  sessions.end(1, 1, null);
  const session = sessions.begin(1, "other", 1);
  assert.equal(claim("two", 1, { session })?.delivery.id, 2);
  assert.deepEqual(queue.openOf(1).map(({ id, state }) => [id, state]), [[1, "unconfirmed"], [2, "sending"]]);
});

test("a turn that finished keeps its answer, which isn't a message that the bot wrote", async (context) => {
  const { fromUser, claim, arrive, end, rows, store } = await team(context);
  ["one", "two"].forEach((mark, index) => {
    fromUser();
    claim(mark);
    arrive(index + 1, mark);
    end(index + 1, mark, { kind: "finished", answer: index ? "" : "Hello" }, 9);
  });
  assert.deepEqual(rows("select delivery.state, message.text, message.author_bot from delivery left join message on message.id = delivery.answer"), [["finished", "Hello", 1], ["finished", null, null]]);
  assert.deepEqual(store.messagesOf(1, 9), []);
  assert.deepEqual(store.cancelMessage(1, 2, 9), { kind: "notFound" });
});

test("a hold is saved with the ending, only in its session, and the next message waits for the empty box", async (context) => {
  const { fromUser, claim, arrive, end, change, rows, queue } = await team(context);
  fromUser();
  fromUser();
  claim("one");
  arrive(1, "one");
  end(1, "one", { kind: "stopped" });
  assert.deepEqual(rows("select held from session"), [["stopped"], [null], [null]]);
  assert.equal(claim("two"), null);
  queue.emptyBox(1);
  assert.equal(claim("two")?.delivery.id, 2);
  change(2, { kind: "sendDoubted" });
  change(2, { kind: "sentAgain", isKnown: false });
  assert.deepEqual(rows("select held from session where id = 1"), [["unconfirmed message"]]);
  assert.deepEqual(rows("select id, message, state, mark from delivery order by id"), [[1, 1, "interrupted", "one"], [2, 2, "cancelled", "two"], [3, 2, "waiting", null]]);
});

const notices = "select notice.kind, delivery.bot, delivery.state, message.author from notice join message on message.id = notice.message join delivery on delivery.message = message.id order by message.id";

test("the bot that wrote gets one message for each delivery and kind, and a doubt doesn't hide the ending", async (context) => {
  const { fromBot, claim, change, arrive, end, rows } = await team(context);
  fromBot(2, "ant");
  claim("one");
  change(1, { kind: "markMissing", mark: "one" }, minute);
  arrive(1, "one", minute);
  change(1, { kind: "markMissing", mark: "one" }, minute);
  assert.deepEqual(rows(notices), [["unconfirmed", 2, "waiting", "app"]]);
  arrive(1, "one", minute);
  end(1, "one", { kind: "stopped" }, minute);
  assert.deepEqual(rows(notices), [["unconfirmed", 2, "waiting", "app"], ["interrupted", 2, "waiting", "app"]]);
  assert.deepEqual(rows("select text from message where author = 'app'"), [["Your message 1 to ant is in doubt: it may have arrived. The app doesn't send it again by itself. Reason: no proof that it arrived"], ["Your message 1 to ant arrived, and its turn was interrupted. Reason: stopped"]]);
});

test("a removed bot, the user, the app and a bot that cancelled its own message get no notice", async (context) => {
  const { fromUser, fromBot, rows, store, path } = await team(context);
  fromBot(2, "ant");
  store.cancelMessage(2, 1, 1);
  fromUser();
  fromBot(3, "ant");
  store.removeBot(3, 1);
  writeIn(path, "insert into message (project, author, text, created_ms) values (1, 'app', 'x', 1); insert into delivery (message, project, bot) values (4, 1, 1)");
  store.removeBot(1, 1);
  assert.deepEqual(rows("select state, reason from delivery"), [["cancelled", "cancelled by its author"], ["cancelled", "bot removed"], ["cancelled", "bot removed"], ["cancelled", "bot removed"]]);
  assert.deepEqual(rows(notices), []);
});

test("a removal tells the bots that wrote, and holds only the session that ends with it", async (context) => {
  const { fromBot, claim, sessions, store, rows } = await team(context);
  fromBot(2, "ant");
  fromBot(3, "ant");
  claim("one");
  sessions.startRemoval(1, 1);
  assert.equal(store.removeBot(1, 1), "sending");
  sessions.doubtSending(1, 2);
  assert.equal(store.removeBot(1, 3), "removed");
  assert.deepEqual(rows(notices), [["unconfirmed", 2, "waiting", "app"], ["cancelled", 2, "waiting", "app"], ["cancelled", 3, "waiting", "app"]]);
  assert.deepEqual(rows("select reason from delivery where bot = 1"), [["bot removed, the message may have arrived"], ["bot removed"]]);
  assert.deepEqual(rows("select id, held from session where ended_ms is null"), [[2, null], [3, null]]);
});

test("after two failed turns only the user goes on, or the click that is saved", async (context) => {
  const { fromUser, fromBot, claim, arrive, change, queue } = await team(context);
  ["one", "two"].forEach((mark, index) => {
    fromUser();
    claim(mark, index + 1);
    arrive(index + 1, mark);
    change(index + 1, { kind: "terminalEnded", mark, turn: failure(true) }, 10 + index);
  });
  fromBot(2, "ant");
  assert.equal(claim("three", 20), null);
  queue.goOn(1, 9);
  assert.equal(claim("three", 20), null);
  queue.goOn(1, 10);
  assert.equal(claim("three", 20)?.delivery.id, 3);
});

test("the last turn decides, also when a cancelled message came after it", async (context) => {
  const { fromUser, fromBot, claim, arrive, change, end, path } = await team(context);
  ["one", "two", "three"].forEach((mark, index) => {
    fromUser();
    claim(mark, index + 1);
    arrive(index + 1, mark);
    if (index === 1) end(2, mark, { kind: "finished", answer: "" }, 11);
    if (index !== 1) change(index + 1, { kind: "terminalEnded", mark, turn: failure(true) }, 10 + index);
  });
  fromBot(2, "ant");
  assert.equal(claim("four", 20)?.delivery.id, 4);
  arrive(4, "four");
  change(4, { kind: "terminalEnded", mark: "four", turn: failure(true) }, 21);
  fromBot(2, "ant");
  writeIn(path, "insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1); insert into delivery (message, project, bot, state, ended_ms) select max(id), 1, 1, 'cancelled', 30 from message");
  assert.equal(claim("five", 40), null);
});

test("a pair counts both directions, is held in the claim, and a message of the user lets go only the pairs of its bot", async (context) => {
  const { fromUser, fromBot, claim, path, rows, queue } = await team(context);
  const sent = (from: number, to: number, count: number, at: number) => withDatabase(path, (database) => {
    database.exec("begin");
    Array.from({ length: count }).forEach(() => {
      const message = database.prepare("insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', ?, 'x', 1)").run(from).lastInsertRowid;
      const delivery = database.prepare("insert into delivery (message, project, bot) values (?, 1, ?)").run(message, to).lastInsertRowid;
      database.prepare("insert into mark (text, delivery, kind, sending_ms) values (?, ?, 'message', ?)").run(`old ${delivery}`, delivery, at);
      database.prepare("update delivery set state = 'finished', session = ?, mark = ?, sending_ms = ?, ended_ms = ? where id = ?").run(to, `old ${delivery}`, at, at, delivery);
    });
    database.exec("commit");
  });
  sent(1, 2, 60, 10);
  sent(2, 1, 59, 20);
  sent(3, 2, 119, 20);
  writeIn(path, "insert into mark (text, delivery, kind, sending_ms, refused_ms) values ('refused', 1, 'message', 20, 20)");
  writeIn(path, "insert into mark (text, delivery, kind, sending_ms) select 'try ' || id, id, 'go on', 20 from delivery");
  fromBot(2, "ant");
  fromBot(3, "ant");
  assert.match(claim("one", hour + 10)?.text ?? "", / from="bay">/);
  writeIn(path, "update delivery set state = 'finished', ended_ms = 1 where state = 'sending'");
  fromBot(2, "ant");
  assert.match(claim("two", hour + 11)?.text ?? "", / from="cedar">/);
  const holds = "select first_bot, second_bot, held_ms, released_ms from pair_hold";
  assert.deepEqual(rows(holds), [[1, 2, hour + 11, null]]);
  writeIn(path, "update delivery set state = 'finished', ended_ms = 1 where state = 'sending'");
  assert.equal(claim("three", 9 * hour), null);
  assert.equal(rows(holds).length, 1);
  fromUser("hello", 9 * hour, [3]);
  assert.deepEqual(rows(holds), [[1, 2, hour + 11, null]]);
  fromUser("hello", 9 * hour, [2]);
  assert.deepEqual(rows(holds), [[1, 2, hour + 11, 9 * hour]]);
  assert.match(claim("three", 9 * hour)?.text ?? "", / from="bay">/);
  writeIn(path, `update delivery set state = 'finished', ended_ms = 1 where state = 'sending'; insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, ${9 * hour})`);
  fromBot(2, "ant");
  assert.equal(claim("four", 9 * hour), null);
  assert.equal(queue.releasePair(2, 1, hour + 11, 9 * hour), false);
  assert.equal(queue.releasePair(2, 1, 9 * hour, 9 * hour), true);
  assert.deepEqual(rows(holds), [[1, 2, hour + 11, 9 * hour], [1, 2, 9 * hour, 9 * hour]]);
  assert.match(claim("four", 9 * hour)?.text ?? "", / from="bay">/);
});

test("a message of the user goes to all of its bots or to none", async (context) => {
  const { fromUser, store, rows } = await team(context);
  store.removeBot(3, 1);
  assert.deepEqual([[1, 3], [1, 9], []].map((to) => fromUser("x", 1, to).kind), ["botNotFound", "botNotFound", "botNotFound"]);
  assert.deepEqual(rows("select * from message"), []);
  assert.deepEqual(fromUser("x", 1, [1, 2, 1]), { kind: "saved", message: 1 });
  assert.deepEqual(rows("select message, bot from delivery"), [[1, 1], [1, 2]]);
});

test("the migration of the queue changes no delivery that exists, and the queue reads them all", () => {
  const database = new DatabaseSync(":memory:");
  const migrations = readMigrations();
  const number = migrations.findIndex(({ sql }) => sql.includes("create table pair_hold"));
  migrations.slice(0, number).forEach((migration) => migrate(database, migration));
  database.exec("insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'droid', '/a', 1)");
  const states = ["waiting", "sending", "arrived", "unconfirmed", "finished", "failed", "interrupted", "cancelled", "cancelled", "unconfirmed"];
  const reasons = [null, null, null, null, null, null, "bot removed", "cancelled by its author", "restored from a copy, may have been sent", "restored from a copy"];
  states.forEach((state, index) => {
    const id = index + 1;
    const ended = ["finished", "failed", "interrupted", "cancelled"].includes(state) ? 5 : null;
    database.prepare("insert into session (bot, opened_ms, ended_ms) values (1, 1, 2)").run();
    database.prepare("insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1)").run();
    database.prepare("insert into delivery (message, project, bot) values (?, 1, 1)").run(id);
    if (state === "waiting") return;
    database.prepare("insert into mark (text, delivery, kind, sending_ms, arrived_ms) values (?, ?, 'message', 3, 4)").run(`m${id}`, id);
    database.prepare("update delivery set state = ?, session = ?, mark = ?, sending_ms = 3, arrived_ms = 4, ended_ms = ?, reason = ? where id = ?").run(state, id, `m${id}`, ended, reasons[index] ?? null, id);
  });
  const tables = ["message", "session", "mark", "delivery"];
  const before = tables.map((table) => database.prepare(`select * from ${table}`).all());
  migrations.slice(number).forEach((migration) => migrate(database, migration));
  const after = tables.map((table, index) => database.prepare(`select ${Object.keys(before[index]?.[0] ?? {}).join(", ")} from ${table}`).all());
  assert.deepEqual(after, before);
  const saved: Delivery[] = [];
  createDeliveries(database, deliveryRules, "/team").changeAll("delivery.bot = ?", 1, (delivery) => {
    saved.push(delivery);
    return null;
  }, 1);
  assert.deepEqual(saved.map(({ state }) => state), states);
  assert.deepEqual(saved.map(({ marks }) => marks.length), states.map((state) => Number(state !== "waiting")));
  assert.ok(saved.every(({ retries }) => retries.tries === 0 && retries.permanentFailures === 0));
});

const dump = (path: string) => withDatabase(path, (database) => ["bot", "session", "message", "delivery", "mark", "notice", "pair_hold", "room", "member", "mention"].map((table) => database.prepare(`select * from ${table}`).all()));
const run = (...values: readonly string[]) => promisify(execFile)(process.execPath, [program, ...values]).then(({ stdout }) => stdout.trim(), (error: { signal?: string }) => error.signal ?? assert.fail(String(error)));

const waiting = "insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 2, 'x', 1); insert into delivery (message, project, bot) values (1, 1, 1);";
const sent = (state: string) => `${waiting} insert into mark (text, delivery, kind, sending_ms) values ('one', 1, 'message', 1); update delivery set state = '${state}', session = 1, mark = 'one', sending_ms = 1;`;
const held = "insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, 1)";
const inRoom = `insert into room (project, name, created_ms) values (1, 'plans', 1); insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 1, 0, 0), (1, 1, 2, 2, 0, 0);
  insert into message (project, author, text, created_ms, room) values (1, 'user', 'a', 1, 1), (1, 'user', 'b', 1, 1); insert into mention (message, bot, position, kind, waits) values (1, 1, 0, 'call', 1), (2, 1, 0, 'call', 1); insert into delivery (message, project, bot, room) values (1, 1, 1, 1);`;
const sendingInRoom = `${inRoom} insert into mark (text, delivery, kind, sending_ms) values ('one', 1, 'message', 1); update delivery set state = 'sending', session = 1, mark = 'one', sending_ms = 1, read_from = 0, read_to = 1, answer_depth = 1; update mention set waits = 0, carried_by = 1 where message = 1;`;
const arrivedInRoom = `${sendingInRoom} update delivery set state = 'arrived', arrived_ms = 1; update message set author = 'bot', author_bot = 2 where id = 1; insert into mention (message, bot, position, kind, waits) values (2, 2, 1, 'call', 1); insert into delivery (message, project, bot, room) values (2, 1, 2, 1); update team set counting_since_ms = 1;`;
const failedInRoom = `${sendingInRoom} update delivery set state = 'failed', ended_ms = 1; update mention set waits = 0;`;
const overLimit = `${inRoom} delete from delivery; update mention set kind = 'over the limit', waits = 0;`;

([["claim", waiting], ["claim", inRoom], ["arrive", sendingInRoom], ["answerInRoom", arrivedInRoom], ["refusedInRoom", arrivedInRoom], ["passTurn", arrivedInRoom], ["refuseInRoom", `${sendingInRoom} insert into delivery (message, project, bot, room) values (2, 1, 1, 1);`], ["writeInRoom", inRoom], ["callAgain", failedInRoom], ["callOverLimit", overLimit], ["removeRoom", inRoom], ["fail", sent("arrived")], ["finish", sent("arrived")], ["sendAgain", sent("unconfirmed")], ["remove", sent("arrived")], ["write", held]] as const).forEach(([action, sql]) => test(`${action}${sql.includes("into room") ? " in a room" : ""}: a process killed at any write leaves all of it or nothing`, { timeout: 60_000 }, async (context) => {
  const { path, folder, close } = await team(context);
  writeIn(path, sql);
  await close();
  const place = temporaryFolder(context);
  const killed = async (at: number) => {
    const copy = join(place, String(at));
    cpSync(folder, copy, { recursive: true });
    const ending = await run(copy, action, String(at));
    const reopened = await openTeam({ rules: deliveryRules, folder: copy, now: () => 200 });
    await reopened.close();
    return { ending, rows: dump(join(copy, "team.db")) };
  };
  const before = dump(path);
  const whole = await killed(1000);
  assert.equal(whole.ending, "");
  assert.notDeepEqual(whole.rows, before);
  const endings: string[] = [];
  for (let first = 0; endings.at(-1) !== ""; first += 4) {
    const results = await Promise.all([0, 1, 2, 3].map((index) => killed(first + index)));
    results.forEach(({ ending, rows }, index) => assert.deepEqual(rows, ending === "" ? whole.rows : before, `${action} ${first + index}`));
    endings.push(...results.map(({ ending }) => ending));
  }
  assert.ok(endings.filter((ending) => ending === "SIGKILL").length >= 4);
}));

test("two processes that claim at the same moment get one delivery", async (context) => {
  const { path, folder, fromUser, rows, close } = await team(context);
  fromUser();
  await close();
  const at = String(Date.now() + 500);
  assert.deepEqual((await Promise.all([run(folder, "race", at), run(folder, "race", at)])).toSorted(), ["false", "true"]);
  assert.equal(rows("select * from mark").length, 1);
  assert.deepEqual(rowsIn(path, "select state from delivery"), [["sending"]]);
});
