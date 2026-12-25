import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createBoard } from "../server/core/team/board.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import { deepestAnswer, depthInTurn } from "../server/core/team/room-calls.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { writeInRoom } from "./room-messages.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const rules = { ...deliveryRules, user: userRules("zoe") };
const hour = 60 * 60 * 1000;
const names = ["maple", "biscuit", "pebble", "walnut"];

async function world(context: TestContext) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const path = join(folder, "team.db");
  const clock = { now: 10 * hour };
  const open = () => openTeam({ rules, folder, now: () => clock.now });
  let team = await open();
  context.after(() => team.close());
  ["one", "two"].forEach((name) => team.store.createProject({ name, cardPrefix: name.toUpperCase() }));
  names.forEach((name, index) => {
    mkdirSync(join(place, name));
    team.store.createBot({ project: name === "walnut" ? 2 : 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false }, 1);
    team.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  team.rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  let marks = 0;
  const change = (delivery: number, event: DeliveryEvent) => team.queue.change(delivery, (saved, now) => afterEvent(saved, event, now), clock.now);
  const claim = (bot: number) => {
    const mark = `m${(marks += 1)}`;
    const letter = team.queue.claim(bot, (line) => chooseDelivery(line, { session: bot, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, clock.now), clock.now);
    if (!letter) return null;
    const { id, room } = letter.delivery;
    return {
      id, room, text: letter.text,
      arrive: () => change(id, { kind: "markFound", mark }),
      refuse: () => change(id, { kind: "sendAnswered", mark, report: { kind: "refused", reason: "notIdle" } }),
      end: (answer: string) => change(id, { kind: "turnRead", mark, turn: { kind: "finished", answer } }),
      fail: () => change(id, { kind: "terminalEnded", mark, turn: { kind: "failed", reason: "Example", isTemporary: false } }),
    };
  };
  const receive = (bot: number) => {
    const letter = claim(bot) ?? assert.fail(`nothing for ${bot}`);
    letter.arrive();
    return letter;
  };
  const write = (bot: number, text: string, { room = "plans", after = null }: { readonly room?: string; readonly after?: number | null } = {}) => team.rooms.writeAsBot({ session: bot, room, text, after }, clock.now);
  return {
    path, clock, claim, receive, write,
    team: () => team,
    ask: (text: string, room = 1) => writeInRoom(team.rooms, room, text, clock.now),
    tell: (bot: number, text = "go") => team.queue.saveUserMessage({ project: 1, to: [bot], text }, clock.now),
    direct: (from: number, to: number, text = "hello") => team.store.saveMessage({ session: from, to: [names[to - 1] ?? ""], text }, clock.now),
    startCard: (bot: number) => {
      const card = createBoard(team.board, () => clock.now).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot, ideaOf: null });
      const key = { project: 1, number: card.kind === "created" ? card.card.number : assert.fail(card.kind) };
      const last = team.board.history(key).at(-1) ?? assert.fail();
      assert.equal(createRuns(team.board, () => clock.now, () => null).start(key, { request: crypto.randomUUID(), version: team.board.card(key)?.version ?? 0, lastLine: { source: last.source, id: last.id }, check: null, missing: null }).kind, "started");
    },
    restart: async () => {
      await team.close();
      team = await open();
    },
    calls: () => rowsIn(path, "select message.text, mention.bot, mention.kind from mention join message on message.id = mention.message where message.author = 'bot' order by message.id, mention.position"),
    lastDepth: () => rowsIn(path, "select depth from message order by id desc limit 1").flat()[0],
    messages: () => rowsIn(path, "select text from message where room is not null order by id").flat(),
    asked: () => team.inbox.calls().map(({ paragraph, place: { kind } }) => [paragraph, kind]),
    rows: (sql: string) => rowsIn(path, sql),
  };
}

type World = Awaited<ReturnType<typeof world>>;
const kindsOf = (saved: ReturnType<World["write"]>) => (saved.kind === "saved" ? saved.mentions.map(({ bot, kind }) => [bot, kind]) : assert.fail(saved.kind));

test("the depth follows the message that began the turn, and is at the limit when the app doesn't know it", () => {
  const direct = { author: "bot", isOfRun: false, depth: 1, answerDepth: null } as const;
  assert.equal(depthInTurn(direct), 2);
  assert.equal(depthInTurn({ ...direct, author: "user", depth: 0 }), 1);
  assert.equal(depthInTurn({ ...direct, author: "app", isOfRun: true, depth: 0 }), 1);
  assert.equal(depthInTurn({ ...direct, author: "app", depth: 0 }), deepestAnswer);
  assert.equal(depthInTurn({ ...direct, depth: 0, answerDepth: 2 }), 2);
  assert.equal(depthInTurn(null), deepestAnswer);
});

test("a message that calls two names wakes only the two", async (context) => {
  const { tell, receive, write, claim, clock } = await world(context);
  tell(1);
  receive(1);
  assert.deepEqual(kindsOf(write(1, "@biscuit and @pebble look")), [[2, "call"], [3, "call"]]);
  assert.match(receive(2).text, /from="maple" calls-you="yes">\n@biscuit and @pebble look/);
  clock.now += hour / 2;
  assert.ok(claim(3));
  assert.equal(claim(1), null);
});

test("a notice without a name wakes nobody, and the next bot called in the room receives it", async (context) => {
  const { tell, receive, write, claim, ask } = await world(context);
  tell(1);
  receive(1).end("done");
  assert.deepEqual(kindsOf(write(1, "The tests pass")), []);
  assert.deepEqual([claim(2), claim(3)], [null, null]);
  ask("@biscuit go on");
  assert.match(receive(2).text, /from="maple">\nThe tests pass\n/);
});

test("everyone, written by a bot, wakes nobody", async (context) => {
  const { tell, receive, write } = await world(context);
  tell(1);
  receive(1);
  assert.deepEqual(kindsOf(write(1, "@everyone look")), []);
});

test("a bot writes only in a room where it is now, with an open session", async (context) => {
  const { team, write, rows, tell, receive } = await world(context);
  team().rooms.createRoom({ project: 2, name: "far", members: [4] }, 1);
  team().rooms.createRoom({ project: 1, name: "small", members: [2] }, 1);
  assert.deepEqual([write(1, "x", { room: "far" }).kind, write(1, "x", { room: "small" }).kind, write(4, "x").kind, write(1, "x", { room: "none" }).kind], ["notMember", "notMember", "notMember", "notMember"]);
  tell(1);
  const turn = receive(1);
  assert.equal(write(1, "one").kind, "saved");
  team().rooms.removeMember(1, 1, 2);
  assert.equal(write(1, "two").kind, "notMember");
  turn.end("three");
  team().rooms.removeRoom(1, 2);
  assert.equal(write(2, "four").kind, "notMember");
  assert.deepEqual(rows("select text from message where room is not null"), [["one"]]);
  assert.equal(write(99, "x").kind, "sessionEnded");
});

test("two bots that call each other by the command stop at the limit of the answers, and the user can go on", async (context) => {
  const { ask, receive, write, claim, calls, team, clock } = await world(context);
  ask("@maple begin");
  const call = (bot: number, text: string) => {
    const turn = receive(bot);
    write(bot, text);
    turn.end("PASS");
    clock.now += 1000;
  };
  call(1, "@biscuit one");
  call(2, "@maple two");
  call(1, "@biscuit three");
  assert.deepEqual(calls(), [["@biscuit one", 2, "call"], ["@maple two", 1, "call"], ["@biscuit three", 2, "over the limit"]]);
  assert.deepEqual([claim(1), claim(2)], [null, null]);
  assert.equal(team().rooms.callOverLimit(4, 2, clock.now).kind, "called");
  call(2, "@maple four");
  assert.deepEqual(calls().at(-1), ["@maple four", 1, "over the limit"]);
});

test("a room and direct messages in turns don't begin the count again", async (context) => {
  const { ask, receive, write, direct, calls, lastDepth } = await world(context);
  ask("@maple begin");
  const first = receive(1);
  write(1, "@biscuit look");
  first.end("PASS");
  const second = receive(2);
  direct(2, 1);
  assert.equal(lastDepth(), 2);
  second.end("PASS");
  receive(1);
  write(1, "@biscuit again");
  assert.deepEqual(calls().at(-1), ["@biscuit again", 2, "over the limit"]);
  direct(1, 2);
  assert.ok(receive(2));
});

test("a turn that the app can't tie to a message calls nobody", async (context) => {
  const { tell, receive, write, team } = await world(context);
  const inTheHand = write(1, "@biscuit look");
  assert.deepEqual([kindsOf(inTheHand), inTheHand.kind === "saved" && inTheHand.isTurnKnown], [[[2, "over the limit"]], false]);
  tell(1);
  receive(1).end("I left the tests running");
  assert.deepEqual(kindsOf(write(1, "@biscuit they pass")), [[2, "over the limit"]]);
  team().store.saveMessage({ session: 1, to: ["biscuit"], text: "x" }, 1);
  receive(2);
  assert.deepEqual(kindsOf(write(2, "@maple look")), [[1, "over the limit"]]);
});

test("a run of a card begins the count, and sending a message again doesn't", async (context) => {
  const { startCard, receive, write, direct, team, clock, tell, lastDepth } = await world(context);
  startCard(1);
  receive(1);
  assert.deepEqual(kindsOf(write(1, "@biscuit look")), [[2, "call"]]);
  tell(3);
  receive(3);
  direct(3, 2);
  receive(2).end("PASS");
  const failing = receive(2);
  failing.fail();
  const repeated = team().inbox.repeat(failing.id, clock.now);
  assert.equal(repeated.kind, "sent");
  assert.equal(lastDepth(), 1);
});

test("the same text in the last hour is written once, and again only on purpose", async (context) => {
  const { write, messages, clock, team, restart } = await world(context);
  assert.equal(write(1, "The tests pass").kind, "saved");
  await restart();
  clock.now += 2 * 60_000;
  assert.deepEqual(write(1, "The tests pass"), { kind: "alreadyThere", message: 1, createdAtMilliseconds: 10 * hour });
  assert.deepEqual([write(2, "The tests pass").kind, write(1, "The tests fail").kind], ["saved", "saved"]);
  assert.equal(write(1, "The tests pass", { after: 1 }).kind, "saved");
  const again = write(1, "The tests pass", { after: 1 });
  assert.deepEqual([again.kind, "message" in again && again.message], ["alreadyThere", 4]);
  team().rooms.createRoom({ project: 1, name: "small", members: [1] }, 1);
  assert.equal(write(1, "The tests pass", { room: "small" }).kind, "saved");
  assert.deepEqual(messages(), ["The tests pass", "The tests pass", "The tests fail", "The tests pass", "The tests pass"]);
});

test("the same text is new after one hour, and not a moment before", async (context) => {
  const { write, clock } = await world(context);
  write(1, "The tests pass");
  clock.now += hour - 1;
  assert.equal(write(1, "The tests pass").kind, "alreadyThere");
  clock.now += 1;
  assert.equal(write(1, "The tests pass").kind, "saved");
});

test("a message written while answering the room comes before the answer, and both go in one delivery", async (context) => {
  const { ask, receive, write, claim, clock } = await world(context);
  ask("@maple begin");
  const turn = receive(1);
  write(1, "@biscuit first");
  assert.equal(claim(2), null);
  clock.now += 1000;
  turn.end("@biscuit second");
  const { text } = receive(2);
  assert.match(text, /calls-you="yes">\n@biscuit first\n[\s\S]*calls-you="yes">\n@biscuit second\n/);
  assert.equal(claim(2), null);
});

test("in a paused team and for a bot that is off, the message is in the room and its call waits", async (context) => {
  const { team, write, tell, receive, claim, messages, clock, path } = await world(context);
  tell(1);
  receive(1);
  team().queue.pause(clock.now);
  assert.deepEqual(kindsOf(write(1, "@biscuit look")), [[2, "call"]]);
  assert.deepEqual([messages(), claim(2)], [["@biscuit look"], null]);
  team().queue.endPause(clock.now);
  writeIn(path, "update bot set is_on = 0 where id = 2");
  assert.equal(claim(2), null);
  writeIn(path, "update bot set is_on = 1 where id = 2");
  assert.ok(claim(2));
});

test("a question by the command enters the Inbox once, also when the answer repeats it", async (context) => {
  const { tell, receive, write, asked, ask, team, rows, clock } = await world(context);
  tell(1);
  const turn = receive(1);
  const saved = write(1, "Done.\n\n@zoe may I merge?");
  write(1, "Done.\n\n@zoe may I merge?");
  turn.end("All ready.\n\n@zoe may I merge?");
  assert.deepEqual(asked(), [["@zoe may I merge?", "room"]]);
  const [call] = team().inbox.calls();
  assert.deepEqual(call?.place, { kind: "room", room: 1, delivery: null, message: saved.kind === "saved" && saved.message });
  ask("yes");
  assert.deepEqual(asked(), []);
  write(1, "@zoe may I merge? The second");
  receive(1).end("PASS");
  tell(1);
  receive(1).end("@zoe another question");
  assert.deepEqual(asked(), [["@zoe may I merge? The second", "room"], ["@zoe another question", "chat"]]);
  const [room, chat] = team().inbox.calls();
  team().inbox.closeCall(chat?.id ?? 0, clock.now);
  assert.deepEqual(asked(), [["@zoe may I merge? The second", "room"]]);
  team().inbox.closeCall(room?.id ?? 0, clock.now);
  assert.deepEqual([asked(), rows("select count(*) from user_call").flat()], [[], [3]]);
});

test("the same question in another turn is another question", async (context) => {
  const { direct, receive, write, asked, clock, team } = await world(context);
  team().rooms.createRoom({ project: 1, name: "small", members: [1, 2] }, 1);
  const turn = (room: string) => {
    direct(2, 1);
    const letter = receive(1);
    write(1, "@zoe may I merge?", { room });
    letter.end("PASS");
    clock.now += 1000;
  };
  turn("plans");
  turn("small");
  assert.equal(asked().length, 2);
  direct(2, 1);
  receive(1).end("@zoe may I merge?");
  assert.deepEqual(asked().map(([, place]) => place), ["room", "room", "chat"]);
  write(1, "@zoe may I merge?\n\nIt waits");
  assert.equal(asked().length, 4);
});

test("the same question in two rooms in one turn enters the Inbox once", async (context) => {
  const { tell, receive, write, asked, team } = await world(context);
  team().rooms.createRoom({ project: 1, name: "small", members: [1, 2] }, 1);
  tell(1);
  receive(1);
  ["plans", "small"].forEach((room) => write(1, "@zoe may I merge?", { room }));
  assert.equal(asked().length, 1);
});

test("the same question of two answers, without the command, stays as it was", async (context) => {
  const { direct, receive, asked } = await world(context);
  ["one", "two"].forEach((text) => {
    direct(2, 1, text);
    receive(1).end("@zoe which?");
  });
  assert.equal(asked().length, 2);
});

test("the migration keeps every question, and an old direct message, open or not, is at the limit", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const known = readMigrations();
  const number = known.findIndex(({ sql }) => sql.includes("message integer unique references message,\n  paragraph"));
  const path = createOldTeam(folder, known.slice(0, number));
  writeIn(path, `
    insert into project (name, card_prefix) values ('one', 'ONE');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'maple', 'claude', '/a', 1), (1, 'biscuit', 'claude', '/b', 1);
    insert into session (bot, opened_ms) values (1, 1), (2, 1);
    insert into room (project, name, created_ms) values (1, 'plans', 1);
    insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 1, 0, 0), (1, 1, 2, 2, 0, 0);
    insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 2, 'open', 1), (1, 'user', null, 'mine', 1);
    insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, 'in the room', 1, 1, 1);
    insert into delivery (message, project, bot) values (1, 1, 1), (2, 1, 2);
    insert into mark (text, delivery, kind, sending_ms) values ('m1', 1, 'message', 1);
    update delivery set session = 1, mark = 'm1', sending_ms = 1, state = 'arrived' where id = 1;
    insert into user_call (project, bot, delivery, paragraph, created_ms, done_ms) values (1, 1, 1, 'asked', 4, null), (1, 2, 2, 'closed', 5, 6);`);
  const team = await openTeam({ rules, folder, now: () => 9, migrations: known });
  const saved = team.rooms.writeAsBot({ session: 1, room: "plans", text: "@biscuit look", after: null }, 9);
  await team.close();
  assert.deepEqual(kindsOf(saved), [[2, "over the limit"]]);
  assert.deepEqual(rowsIn(path, "select depth from message order by id limit 3").flat(), [3, 0, 1]);
  assert.deepEqual(rowsIn(path, "select id, bot, delivery, message, paragraph, created_ms, done_ms from user_call order by id"), [[1, 1, 1, null, "asked", 4, null], [2, 2, 2, null, "closed", 5, 6]]);
});

const callsIn = (text: string) => [...text.matchAll(/calls-you="yes"[^>]*>\n([^<]*?#\d+#)/g)].map(([, call = ""]) => call);

const count = (counts: Map<string, number>, bot: number, letter: { readonly text: string }) => callsIn(letter.text).forEach((call) => counts.set(`${bot} ${call}`, (counts.get(`${bot} ${call}`) ?? 0) + 1));

// Each bot calls all the others in every turn, by the command, by the answer and by direct messages.
// The room must become quiet without the user, and each call must arrive exactly once.
async function simulate(context: TestContext, seed: number) {
  let state = seed * 7919 + 13;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const isLikely = (chance: number) => random() < chance;
  const { team, clock, claim, write, direct, startCard, restart, ask, rows } = await world(context);
  team().rooms.createRoom({ project: 1, name: "small", members: [1, 2, 3] }, 1);
  const bots = [1, 2, 3];
  const open = new Map<number, NonNullable<ReturnType<typeof claim>>>();
  const arrivals = new Map<string, number>();
  const wanted = new Map<string, number>();
  let texts = 0;
  const callAll = (bot: number) => `${bots.filter((other) => other !== bot).map((other) => `@${names[other - 1]}`).join(" ")} #${(texts += 1)}#`;

  async function step(isUserHere: boolean): Promise<void> {
    clock.now += 60_000 + Math.floor(random() * 20 * 60_000);
    const bot = bots[Math.floor(random() * bots.length)] ?? 1;
    const others = bots.filter((other) => other !== bot);
    const writes = () => {
      if (isLikely(0.7)) write(bot, callAll(bot), { room: isLikely(0.5) ? "plans" : "small" });
      if (isLikely(0.3)) direct(bot, others[Math.floor(random() * others.length)] ?? 1, "go on");
    };
    if (isLikely(0.03)) await restart();
    const turn = open.get(bot);
    if (!turn) {
      if (isLikely(0.15)) return writes();
      const letter = claim(bot);
      if (!letter) return;
      if (isLikely(0.1)) return void letter.refuse();
      letter.arrive();
      count(arrivals, bot, letter);
      return void open.set(bot, letter);
    }
    writes();
    if (isLikely(0.4)) return;
    open.delete(bot);
    if (!isLikely(0.15)) return void turn.end(callAll(bot));
    turn.fail();
    // After two failures in a row a bot waits for the user, and that isn't what this test looks at.
    team().queue.goOn(bot, clock.now);
    if (!isUserHere) return;
    if (turn.room === null) return void team().inbox.repeat(turn.id, clock.now);
    if (team().rooms.callAgain(turn.id, clock.now).kind === "called") count(wanted, bot, turn);
  }

  ask(`@maple @biscuit @pebble #${(texts += 1)}#`);
  startCard(2);
  for (let index = 0; index < 60; index += 1) {
    if (index === 30) startCard(1);
    await step(true);
  }
  const openInRooms = () => rows("select id from delivery where room is not null and ended_ms is null").length;
  let left = 600;
  for (; left > 0 && openInRooms() > 0; left -= 1) await step(false);
  assert.ok(left > 0, `seed ${seed}: the rooms never became quiet. ${JSON.stringify(rows("select bot, room, state, count(*) from delivery where ended_ms is null group by 1, 2, 3"))}`);
  const calls = rows("select mention.bot, message.text from mention join message on message.id = mention.message where mention.kind = 'call'").map((row) => (row as readonly unknown[]).join(" "));
  calls.forEach((call) => assert.equal(arrivals.get(call) ?? 0, 1 + (wanted.get(call) ?? 0), `seed ${seed}: ${call}`));
  return { calls: calls.length, ignored: rows("select 1 from mention where kind = 'over the limit'").length };
}

for (const seed of [1, 2, 3, 4]) {
  test(`bots that always call each other become quiet without the user, and each call arrives once (${seed})`, async (context) => {
    const { calls, ignored } = await simulate(context, seed);
    context.diagnostic(`${calls} calls, ${ignored} over the limit`);
    assert.ok(calls > 10 && ignored > 10);
  });
}
