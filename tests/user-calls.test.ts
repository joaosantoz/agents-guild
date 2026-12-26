import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { parseConfiguration } from "../server/configuration.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { createBoard } from "../server/core/team/board.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { createInbox } from "../server/core/team/inbox.ts";
import { chooseDelivery, deliveryRules } from "../server/core/team/queue.ts";
import type { Turn } from "../server/core/team/turn.ts";
import { longestParagraph, userRules } from "../server/core/team/user-calls.ts";
import { inboxRoutes } from "../server/http/inbox.ts";
import { writeInRoom } from "./room-messages.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const ant: Caller = { kind: "bot", bot: 1 };
const rules = { ...deliveryRules, user: userRules("zoe") };
const finished = (answer: string): Turn => ({ kind: "finished", answer });
const configured = (name: string) => parseConfiguration({ agents: { droid: ["droid"] }, team: { folder: "/t", user: name } }).team?.user;
const callIn = (text: string, bots: readonly string[] = ["ant"]) => userRules("zoe").callIn(text, bots);

async function world(context: TestContext, given: typeof deliveryRules = rules) {
  const place = temporaryFolder(context);
  const folder = join(place, "team");
  const path = join(folder, "team.db");
  const clock = { now: 100 };
  const open = () => openTeam({ rules: given, folder, now: () => clock.now });
  let team = await open();
  context.after(() => team.close());
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  const bot = (name: string) => ({ project: 1, name, agent: "claude", folder: join(place, name), description: "", reusesFolder: false });
  ["ant", "bay"].forEach((name, index) => {
    mkdirSync(join(place, name));
    team.store.createBot(bot(name), 1);
    team.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  team.rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  let marks = 0;
  const change = (delivery: number, event: DeliveryEvent) => team.queue.change(delivery, (saved, now) => afterEvent(saved, event, now), clock.now);
  const receive = (receiver: number) => {
    const mark = `m${(marks += 1)}`;
    const letter = team.queue.claim(receiver, (line) => chooseDelivery(line, { session: receiver, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, mark, clock.now), clock.now);
    const { id } = letter?.delivery ?? assert.fail(`Nothing was claimed for ${receiver}`);
    change(id, { kind: "markFound", mark });
    return { id, end: (turn: Turn) => change(id, { kind: "turnRead", mark, turn }) };
  };
  const tell = (receiver: number, text = "go") => team.queue.saveUserMessage({ project: 1, to: [receiver], text }, clock.now);
  let changes = 0;
  return {
    path, clock, bot, receive, tell,
    team: () => team,
    board: () => createBoard(team.board, () => clock.now),
    inbox: () => createInbox({ store: team.inbox, onChange: () => (changes += 1), now: () => clock.now }),
    changes: () => changes,
    restart: async () => {
      await team.close();
      team = await open();
    },
    ask: (receiver: number, answer: string) => {
      tell(receiver);
      const received = receive(receiver);
      received.end(finished(answer));
      return received.id;
    },
    askInRoom: (answer: string) => {
      writeInRoom(team.rooms, 1, "@ant go", clock.now);
      const received = receive(1);
      received.end(finished(answer));
      return received.id;
    },
    card: (caller: Caller = user) => createBoard(team.board, () => clock.now).create(caller, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null }),
    calls: () => team.inbox.calls().map(({ paragraph }) => paragraph),
    rows: (sql: string) => rowsIn(path, sql),
  };
}

test("the call is the last paragraph that names the user, whole", () => {
  assert.equal(callIn("Done.\n\n@zoe one?\n\nSome more\ntext, @Zoe: which\none?\n \nThe end"), "Some more\ntext, @Zoe: which\none?");
  assert.equal(callIn("Nothing to ask"), null);
  assert.equal(callIn("`a\nb`\n@zoe after code of two lines"), "`a\nb`\n@zoe after code of two lines");
  assert.equal(callIn("a\vb\n@zoe after another sign"), "a\vb\n@zoe after another sign");
  assert.equal(callIn("```\ncode\n\n```\n\n@zoe here"), "@zoe here");
});

test("a name in code, in a quote, in a link or as @@name is no call", () => {
  ["_@zoe, which?_", "_Which one, @zoe_"].forEach((text) => assert.equal(callIn(text), text));
  ["`@zoe`", "```\n@zoe\n```", "> @zoe", "@@zoe", "https://example.com/@zoe", "me@zoe", "@zoey", "zoe", "[see `a\nb`](@zoe)"].forEach((text) => assert.equal(callIn(text), null, text));
});

test("the name of a bot that begins with the one of the user calls only the bot", () => {
  assert.equal(callIn("@zoe.b look", ["zoe.b"]), null);
  assert.equal(callIn("@zoe look", ["zoe.b"]), "@zoe look");
});

test("the names of a very long line are found in time", () => {
  const start = performance.now();
  assert.equal(callIn(`${"@ant ".repeat(80_000)}${"x".repeat(400_000)}`), null);
  assert.ok(performance.now() - start < 5000);
});

test("a very long paragraph is cut around the name", () => {
  const paragraph = callIn(`${"a ".repeat(5000)}@zoe which?${" b".repeat(5000)}`) ?? "";
  assert.ok(paragraph.includes("@zoe which?"));
  assert.equal(paragraph.length, longestParagraph + 2);
  assert.match(paragraph, /^….*…$/s);
  assert.match(callIn(`${"a ".repeat(5000)}@zoe`) ?? "", /^….*@zoe$/s);
});

test("the name of the user is one that a bot could have, and no bot takes it", async (context) => {
  assert.equal(configured("Zoe\u0308"), "Zo\u00eb");
  const { team, bot } = await world(context);
  assert.equal(team().store.createBot(bot("ZOE"), 1).kind, "nameOfUser");
  assert.equal(team().store.renameBot(1, "Zoe"), "nameOfUser");
});

test("nobody calls the user without a name in the configuration, or while a bot has it", async (context) => {
  const without = await world(context, deliveryRules);
  without.ask(1, "@zoe which?");
  assert.deepEqual(without.calls(), []);
  const taken = await world(context);
  writeIn(taken.path, "update bot set name = 'Zoe' where id = 2");
  taken.ask(1, "@zoe which?");
  assert.deepEqual(taken.calls(), []);
});

test("an answer in a chat, one in a room and a comment call the user from their places", async (context) => {
  const { ask, askInRoom, card, board, team, restart, path } = await world(context);
  const chat = ask(1, "@zoe chat?");
  const room = askInRoom("@zoe room?");
  card();
  board().comment(ant, { project: 1, number: 1 }, "@zoe card?");
  const expected = [
    { id: 1, project: 1, bot: 1, place: { kind: "chat", delivery: chat }, paragraph: "@zoe chat?", createdAtMilliseconds: 100 },
    { id: 2, project: 1, bot: 1, place: { kind: "room", room: 1, delivery: room, message: Number(rowsIn(path, `select answer from delivery where id = ${room}`).flat()[0]) }, paragraph: "@zoe room?", createdAtMilliseconds: 100 },
    { id: 3, project: 1, bot: 1, place: { kind: "card", number: 1 }, paragraph: "@zoe card?", createdAtMilliseconds: 100 },
  ];
  assert.deepEqual(team().inbox.calls(), expected);
  await restart();
  assert.deepEqual(team().inbox.calls(), expected);
});

test("a message between bots and a comment of the user call nobody, and the answer to a bot does", async (context) => {
  const { team, receive, card, board, calls } = await world(context);
  team().store.saveMessage({ session: 2, to: ["ant"], text: "@zoe said so" }, 100);
  card();
  board().comment(user, { project: 1, number: 1 }, "@zoe is me");
  assert.deepEqual(calls(), []);
  receive(1).end(finished("@zoe is that right?"));
  assert.deepEqual(calls(), ["@zoe is that right?"]);
});

test("an answer that doesn't enter the room calls nobody", async (context) => {
  const { askInRoom, tell, receive, team, calls, rows } = await world(context);
  ["PASS", " ", "@zoe \u0007", `@zoe ${"x".repeat(100_001)}`].forEach(askInRoom);
  writeInRoom(team().rooms, 1, "@bay go", 100);
  const received = receive(2);
  team().rooms.removeMember(1, 2, 100);
  received.end(finished("@zoe which?"));
  assert.deepEqual(calls(), []);
  assert.deepEqual(rows("select count(*) from delivery where state = 'finished' and answer is null"), [[5]]);
  tell(1);
});

test("a stop between the end of the turn and the call leaves neither, and the next reading makes one", async (context) => {
  const { tell, receive, path, calls, rows, restart } = await world(context);
  tell(1);
  const received = receive(1);
  writeIn(path, "create trigger stops before insert on user_call begin select raise(abort, 'stopped'); end");
  assert.throws(() => received.end(finished("@zoe which?")), /stopped/);
  assert.deepEqual(rows("select state, answer from delivery"), [["arrived", null]]);
  writeIn(path, "drop trigger stops");
  await restart();
  received.end(finished("@zoe which?"));
  received.end(finished("@zoe which?"));
  assert.deepEqual(calls(), ["@zoe which?"]);
});

test("a stop while a comment is saved leaves neither the comment nor the call", async (context) => {
  const { card, board, path, rows } = await world(context);
  card();
  writeIn(path, "create trigger stops before insert on user_call begin select raise(abort, 'stopped'); end");
  assert.throws(() => board().comment(ant, { project: 1, number: 1 }, "@zoe which?"), /stopped/);
  assert.deepEqual(rows("select count(*) from card_change where field = 'comment'"), [[0]]);
});

test("only a later message of the user to that bot answers its call in the chat", async (context) => {
  const { tell, receive, ask, askInRoom, team, calls } = await world(context);
  tell(1);
  const received = receive(1);
  tell(1, "already in the queue");
  received.end(finished("@zoe first?"));
  assert.deepEqual(calls(), ["@zoe first?"]);
  receive(1).end(finished("Going on"));
  ask(2, "@zoe other?");
  askInRoom("@zoe room?");
  team().store.saveMessage({ session: 2, to: ["ant"], text: "hello" }, 100);
  assert.deepEqual(calls(), ["@zoe first?", "@zoe other?", "@zoe room?"]);
  tell(1);
  assert.deepEqual(calls(), ["@zoe other?", "@zoe room?"]);
});

test("a message of the user in a room answers the calls of that room only", async (context) => {
  const { ask, askInRoom, team, calls } = await world(context);
  ask(1, "@zoe chat?");
  askInRoom("@zoe room?");
  team().rooms.createRoom({ project: 1, name: "other", members: [1] }, 1);
  writeInRoom(team().rooms, 2, "@ant hello", 100);
  assert.deepEqual(calls(), ["@zoe chat?", "@zoe room?"]);
  writeInRoom(team().rooms, 1, "@bay hello", 100);
  assert.deepEqual(calls(), ["@zoe chat?"]);
});

test("a comment or an approval of the user answers the calls of a card, and an edit or a move doesn't", async (context) => {
  const { card, board, team, tell, calls } = await world(context);
  const key = { project: 1, number: 1 };
  const change = (caller: Caller, request: Parameters<ReturnType<typeof board>["change"]>[3]) => assert.equal(board().change(caller, key, team().board.card(key)?.version ?? 0, request).kind, "changed");
  const comment = () => board().comment(ant, key, "@zoe which?");
  card();
  card();
  team().board.setManager(2, true, 1);
  comment();
  change(user, { kind: "edit", title: "Other" });
  change(user, { kind: "move", place: "todo", before: null });
  change({ kind: "bot", bot: 2 }, { kind: "approve", reason: "It is small" });
  board().comment({ kind: "bot", bot: 2 }, key, "I think so");
  board().comment(user, { project: 1, number: 2 }, "Another card");
  tell(1);
  assert.equal(calls().length, 1);
  change(user, { kind: "approve" });
  assert.equal(calls().length, 0);
  comment();
  board().comment(user, key, "This one");
  assert.equal(calls().length, 0);
  comment();
  change(user, { kind: "remove" });
  assert.equal(calls().length, 0);
});

test("the calls of a removed bot and of a removed room leave", async (context) => {
  const { ask, askInRoom, team, calls } = await world(context);
  ask(2, "@zoe bay?");
  askInRoom("@zoe room?");
  team().rooms.removeRoom(1, 100);
  assert.deepEqual(calls(), ["@zoe bay?"]);
  team().store.removeBot(2, 100);
  assert.deepEqual(calls(), []);
});

test("Done closes the calls of that bot in that place that the page showed, and not a later one", async (context) => {
  const { team, receive, askInRoom, ask, card, board, inbox, changes, calls, rows, clock } = await world(context);
  const askedByBot = (answer: string) => {
    team().store.saveMessage({ session: 2, to: ["ant"], text: "hello" }, 100);
    receive(1).end(finished(answer));
  };
  ask(2, "@zoe bay");
  ["@zoe 1", "@zoe 2", "@zoe 3"].forEach(askedByBot);
  askInRoom("@zoe room");
  card();
  card();
  [1, 2].forEach((number) => board().comment(ant, { project: 1, number }, `@zoe card ${number}`));
  clock.now = 200;
  assert.equal(inbox().closeCall(3), "closed");
  assert.deepEqual(calls(), ["@zoe bay", "@zoe 3", "@zoe room", "@zoe card 1", "@zoe card 2"]);
  clock.now = 300;
  assert.deepEqual([inbox().closeCall(3), inbox().closeCall(5), inbox().closeCall(6), inbox().closeCall(99)], ["closed", "closed", "closed", "notFound"]);
  assert.deepEqual(calls(), ["@zoe bay", "@zoe 3", "@zoe card 2"]);
  assert.deepEqual(rows("select id, done_ms from user_call where done_ms is not null order by id"), [[2, 200], [3, 200], [5, 300], [6, 300]]);
  assert.equal(changes(), 5);
});

test("Done on a message that ended badly is saved once, and one that didn't is refused", async (context) => {
  const { tell, receive, inbox, rows, clock, ask } = await world(context);
  tell(1);
  const received = receive(1);
  assert.equal(inbox().closeDelivery(received.id), "notEnded");
  received.end({ kind: "stopped" });
  assert.deepEqual([inbox().closeDelivery(received.id), inbox().closeDelivery(9)], ["closed", "notFound"]);
  clock.now = 200;
  inbox().closeDelivery(received.id);
  assert.deepEqual(rows("select state, inbox_done_ms from delivery"), [["interrupted", 100]]);
  assert.equal(inbox().closeDelivery(ask(2, "Done")), "notEnded");
});

test("a message that ended badly goes again once, as a new message with the same author and text", async (context) => {
  const { tell, receive, inbox, rows, restart, ask, calls, team } = await world(context);
  ask(1, "@zoe which?");
  team().store.saveMessage({ session: 2, to: ["ant"], text: "from bay" }, 100);
  const received = receive(1);
  assert.equal(inbox().repeat(received.id).kind, "notEnded");
  received.end({ kind: "stopped" });
  const sent = inbox().repeat(received.id);
  assert.equal(sent.kind, "sent");
  await restart();
  assert.deepEqual(inbox().repeat(received.id), sent);
  assert.deepEqual(rows(`select author, author_bot, text from message where text = 'from bay'`), [["bot", 2, "from bay"], ["bot", 2, "from bay"]]);
  assert.deepEqual(rows(`select bot, state from delivery where message = ${sent.kind === "sent" && sent.message}`), [[1, "waiting"]]);
  assert.deepEqual(rows(`select inbox_done_ms from delivery where id = ${received.id}`), [[100]]);
  assert.deepEqual(calls(), ["@zoe which?"]);
  tell(2);
  const other = receive(2);
  other.end({ kind: "stopped" });
  team().store.removeBot(2, 100);
  assert.deepEqual([inbox().repeat(other.id).kind, inbox().repeat(99).kind], ["botRemoved", "notFound"]);
});

test("a call of a room goes again only there, and that takes its line away", async (context) => {
  const { team, receive, inbox, rows } = await world(context);
  writeInRoom(team().rooms, 1, "@ant go", 100);
  const received = receive(1);
  received.end({ kind: "stopped" });
  assert.equal(inbox().repeat(received.id).kind, "inRoom");
  assert.equal(team().rooms.callAgain(received.id, 150).kind, "called");
  assert.deepEqual(rows(`select inbox_done_ms from delivery where id = ${received.id}`), [[150]]);
});

test("the migration marks as seen only what had already ended", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const known = readMigrations();
  const path = createOldTeam(folder, known.filter(({ number }) => number < 13));
  writeIn(path, `
    insert into project (name, card_prefix) values ('one', 'ONE');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '/a', 1);
    insert into session (bot, opened_ms) values (1, 1);
    insert into message (project, author, text, created_ms) values (1, 'user', 'a', 1), (1, 'user', 'b', 1), (1, 'user', 'c', 1), (1, 'user', 'd', 1);
    insert into delivery (message, project, bot) values (1, 1, 1), (2, 1, 1), (3, 1, 1), (4, 1, 1);
    insert into mark (text, delivery, kind, sending_ms) values ('m1', 1, 'message', 1), ('m2', 2, 'message', 1), ('m3', 3, 'message', 1);
    update delivery set session = 1, mark = 'm' || id, sending_ms = 1, state = case id when 1 then 'failed' when 2 then 'interrupted' else 'arrived' end, ended_ms = case when id < 3 then 7 end where id < 4;`);
  await (await openTeam({ rules, folder, now: () => 9, migrations: known })).close();
  assert.deepEqual(rowsIn(path, "select state, inbox_done_ms from delivery order by id"), [["failed", 7], ["interrupted", 7], ["arrived", null], ["waiting", null]]);
});

test("the routes ask for the warning before a message goes again, and refuse what doesn't exist", async (context) => {
  const { tell, receive, inbox, ask, rows } = await world(context);
  ask(1, "@zoe which?");
  tell(1);
  const received = receive(1);
  received.end({ kind: "stopped" });
  const routes = inboxRoutes(inbox(), { open: () => [], goOn: () => assert.fail("no crash"), close: () => assert.fail("no crash") });
  const post = async (path: string, id: string | number, body: unknown = {}) => {
    const route = routes.find(({ pattern }) => pattern === `/api/team/inbox/${path}`) ?? assert.fail(path);
    return (await route.answer({ parameters: { id: String(id) }, body, query: new URLSearchParams() })).status;
  };
  const again = (id: string | number, body?: unknown) => post("deliveries/:id/send-again", id, body);
  assert.deepEqual([await again(received.id), await again(received.id, { mayRepeatWork: false }), await again(received.id, null)], [400, 400, 400]);
  assert.deepEqual(rows("select count(*) from message where text = 'go'"), [[2]]);
  assert.deepEqual([await again(received.id, { mayRepeatWork: true }), await again("x", { mayRepeatWork: true }), await again(1, { mayRepeatWork: true })], [200, 404, 409]);
  assert.deepEqual([await post("calls/:id/done", 1), await post("calls/:id/done", 9), await post("deliveries/:id/done", received.id), await post("deliveries/:id/done", 1), await post("deliveries/:id/done", 99)], [204, 404, 204, 409, 404]);
});
