import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before, type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import { actionOf } from "../server/command/words.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBotStarts } from "../server/core/team/bot-starts.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { textOfArchived } from "../server/core/team/notices.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { callsOf } from "../server/core/team/room-calls.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import type { ArchiveRefusal, Archived } from "../server/core/ports/archives.ts";
import { createTeamCommand } from "../server/core/team/command.ts";
import type { Answer } from "../server/http/routes.ts";
import { knownLooks, teamRoutes } from "../server/http/team.ts";
import { choicesWith, notArchivedOf } from "../web/team/archived.ts";
import { noUsage, noWorktrees, resultsOf, startsOf } from "./command-team.ts";
import { deliveringWorld } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const [maple, biscuit, cedar] = [1, 2, 3];
const user: Caller = { kind: "user" };
const key = (number: number) => ({ project: 1, number });
const command = "/t/bin/guild";
const reminder = { session: biscuit, text: "look again", afterMilliseconds: 50, most: 5 };

// The migrations take seconds on a slow disk, so each test copies one team that was made before.
const made = join(mkdtempSync(join(tmpdir(), "archives-")), "team");
after(() => rmSync(join(made, ".."), { recursive: true }));

before(async () => {
  const team = await openTeam({ rules: deliveryRules, folder: made, now: () => 1 });
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "biscuit", "cedar"].forEach((name, index) => {
    const folder = join(made, "..", name);
    mkdirSync(folder);
    team.store.createBot({ project: 1, name, agent: "claude", folder, description: `Does ${name}`, reusesFolder: false }, 1);
    team.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  team.rooms.createRoom({ project: 1, name: "plans", members: [maple, biscuit, cedar] }, 1);
  team.board.setStarter(biscuit, true, 1);
  team.board.setOperator(biscuit, true, 1);
  await team.close();
});

async function place(context: TestContext) {
  const folder = join(temporaryFolder(context), "team");
  cpSync(made, folder, { recursive: true });
  const path = join(folder, "team.db");
  const clock = { now: 10 };
  const open = () => openTeam({ rules: deliveryRules, folder, now: () => clock.now });
  let team: OpenTeam = await open();
  context.after(() => team.close().catch(() => undefined));
  const restart = async () => {
    await team.close();
    team = await open();
  };
  const rows = (sql: string) => rowsIn(path, sql) as readonly (readonly unknown[])[];
  const write = (sql: string) => writeIn(path, sql);
  const board = () => createBoard(team.board, () => clock.now);
  const read = (number: number) => team.board.card(key(number)) ?? assert.fail(`no card ${number}`);
  const change = (number: number, request: CardRequest) => board().change(user, key(number), read(number).version, request).kind;
  const card = (bot: number | null) => board().create(user, { project: 1, title: "Example", details: "Do it", doneWhen: "", priority: null, cardKind: null, bot, ideaOf: null });
  const startByUser = (number: number) => {
    const { source, id } = team.board.history(key(number)).at(-1) ?? assert.fail("no history");
    return createRuns(team.board, () => clock.now, () => "1 /work", command).start(key(number), { request: crypto.randomUUID(), version: read(number).version, lastLine: { source, id }, check: null, missing: null }).kind;
  };
  const startByBot = (number: number, starter: number) => {
    change(number, { kind: "approve" });
    return createBotStarts(team.board, () => clock.now, () => "1 /work", command).start(starter, key(number), { version: read(number).version, check: null }).kind;
  };
  const off = (bot: number) => {
    team.sessions.turnOff(bot, null, clock.now);
    write(`update session set ended_ms = ${clock.now} where bot = ${bot} and ended_ms is null`);
  };
  const archive = (bot = maple) => {
    off(bot);
    return team.store.archiveBot(bot, clock.now);
  };
  const fromUser = (text: string, ...to: readonly number[]) => team.queue.saveUserMessage({ request: crypto.randomUUID(), project: 1, to, text }, clock.now).kind;
  const fromBot = (session: number, text: string, ...to: readonly string[]) => team.store.saveMessage({ session, to, text }, clock.now).kind;
  const chooseLead = (bot: number, lead: number) => team.store.chooseLead(bot, team.store.bots(1).find(({ id }) => id === bot)?.lead.version ?? assert.fail(), lead).kind;
  // A bot calls others only in a turn that the user began.
  const works = (bot: number) => {
    fromUser("work", bot);
    write(`insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'work', max(id), 'message', 5, 6 from delivery; update delivery set state = 'arrived', session = ${bot}, mark = 'work', sending_ms = 5, arrived_ms = 6 where id = (select max(id) from delivery)`);
  };
  const inRoom = (session: number, text: string) => team.rooms.writeAsBot({ session, room: "plans", text, after: null, inRoom: true }, clock.now);
  const deliveries = (bot: number) => rows(`select message.text, delivery.state, delivery.reason from delivery join message on message.id = delivery.message where delivery.bot = ${bot} order by delivery.id`);
  const waiting = (bot: number) => rows(`select message.text from delivery join message on message.id = delivery.message where delivery.bot = ${bot} and delivery.state = 'waiting' order by delivery.id`).flat();
  return { folder, path, clock, team: () => team, restart, rows, write, card, change, read, startByUser, startByBot, off, archive, fromUser, fromBot, inRoom, works, chooseLead, deliveries, waiting };
}

const cancelled = (message: number) => `Your message ${message} to maple was cancelled. Reason: the user archived the bot`;

type Place = Awaited<ReturnType<typeof place>>;

test("a bot comes back with everything that it had, turned off, and no file is deleted", async (context) => {
  const { team, rows, card, off, archive, fromUser, write, restart } = await place(context);
  const { store, board } = team();
  assert.equal(store.createCategory(1, store.categories()[0]?.version ?? assert.fail(), "Makers").kind, "saved");
  write("insert or ignore into bot_category (bot, category) select 1, id from category limit 1");
  store.chooseLead(maple, store.bots(1)[0]?.lead.version ?? 0, cedar);
  store.chooseLook(maple, store.bots(1)[0]?.look.version ?? 0, { color: "blue" });
  board.setManager(maple, true, 1);
  card(maple);
  fromUser("for later", maple);
  off(maple);
  const tables = ["project", "message", "delivery", "card", "card_change", "permission", "member", "bot_category", "category", "session", "room"];
  const saved = () => [...tables.map((table) => rows(`select * from ${table}`)), rows("select id, name, folder, description, class, color, lead, lead_version, is_on, removed_ms, removing_ms from bot")];
  const first = saved();
  assert.equal(archive().kind, "archived");
  assert.deepEqual([store.bots(1)[0]?.archivedAtMilliseconds, saved()], [10, first]);
  await restart();
  assert.equal(team().store.bots(1)[0]?.archivedAtMilliseconds, 10);
  assert.deepEqual(team().store.bringBackBot(maple, 20), { kind: "broughtBack", messagesOfUser: 1 });
  assert.deepEqual([team().store.bots(1)[0]?.archivedAtMilliseconds, team().store.bots(1)[0]?.isOn, saved()], [null, false, first]);
  assert.equal(team().sessions.lastConversation(maple), "conversation maple");
  assert.ok(existsSync(join(made, "..", "maple")));
});

test("what stops the archive changes nothing", async (context) => {
  const world = await place(context);
  const { team, write, off, fromUser } = world;
  const refused = (kind: string) => {
    assert.deepEqual(team().store.archiveBot(maple, 10), { kind });
    assert.deepEqual(world.rows("select archived_ms from bot"), [[null], [null], [null]]);
  };
  refused("botIsOn");
  write("update bot set is_on = 0 where id = 1");
  refused("stillClosing");
  off(maple);
  write("update bot set removing_ms = 5 where id = 1");
  refused("beingRemoved");
  write("update bot set removing_ms = null where id = 1");
  fromUser("being sent", maple);
  write("insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 9); update delivery set state = 'sending', session = 1, mark = 'm', sending_ms = 9");
  refused("messageBeingSent");
  assert.deepEqual([team().store.archiveBot(9, 10), team().store.bringBackBot(9, 10), team().store.waitingOfBot(9)], [{ kind: "notFound" }, { kind: "notFound" }, null]);
});

test("a message of the user whose try is still being read stops the archive", async (context) => {
  const { team, write, off, fromUser } = await place(context);
  fromUser("first", maple);
  fromUser("second", maple);
  off(maple);
  write("insert into mark (text, delivery, kind, sending_ms) values ('m2', 2, 'message', 5); insert into early_try (mark, delivery, bot, session, joined, sending_ms) values ('m2', 2, 1, 1, 1, 5)");
  assert.deepEqual(team().store.archiveBot(maple, 10), { kind: "turnBeingRead" });
});

test("a model that the user chose for the next start doesn't stop the archive", async (context) => {
  const { write, archive } = await place(context);
  write(`insert into model_change (bot, request, model, effort, accepts, asked_ms, step_ms) values (1, '${crypto.randomUUID()}', 'one', 'high', 'wait', 5, 5)`);
  assert.equal(archive().kind, "archived");
});

test("reminders and what bots wrote end, each author reads it, and what the user wrote waits", async (context) => {
  const { team, archive, fromUser, fromBot, waiting, deliveries, rows } = await place(context);
  team().ownReminders.add({ ...reminder, session: maple }, 10);
  fromUser("from the user", maple);
  fromBot(biscuit, "one", "maple");
  fromBot(biscuit, "two", "maple");
  fromBot(cedar, "three", "maple");
  assert.deepEqual(team().store.waitingOfBot(maple), { cards: [], messagesOfUser: 1, otherMessages: 3, questions: 0, reminders: 1 });
  assert.deepEqual(archive(), { kind: "archived", ended: { cards: [], messagesOfUser: 1, otherMessages: 3, questions: 0, reminders: 1 } });
  assert.deepEqual(waiting(maple), ["from the user"]);
  assert.deepEqual(deliveries(maple).slice(1).map(([, state, reason]) => [state, reason]), Array.from({ length: 3 }, () => ["cancelled", "the user archived the bot"]));
  assert.deepEqual([waiting(biscuit), waiting(cedar)], [[2, 3].map(cancelled), [4].map(cancelled)]);
  assert.deepEqual(rows("select sent_ms, cancelled_ms from own_reminder"), [[null, 10]]);
  assert.deepEqual([team().ownReminders.nextAtMilliseconds(), team().ownReminders.sendDue(() => "text", 1000)], [null, 0]);
});

test("in a room the calls of bots end and the one of the user waits for the bot", async (context) => {
  const { team, archive, inRoom, works, waiting, rows } = await place(context);
  works(biscuit);
  assert.equal(inRoom(biscuit, "@maple look at this").kind, "saved");
  writeInRoom(team().rooms, 1, "@maple and at this", 10);
  assert.deepEqual(team().store.waitingOfBot(maple), { cards: [], messagesOfUser: 1, otherMessages: 1, questions: 0, reminders: 0 });
  archive();
  assert.deepEqual(rows("select message, state, reason from delivery where bot = 1 order by id"), [[2, "cancelled", "the user archived the bot"], [3, "waiting", null]]);
  assert.deepEqual(rows("select message, waits, carried_by from mention where bot = 1 order by message"), [[2, 0, 2], [3, 1, null]]);
  assert.deepEqual(waiting(biscuit), [textOfArchived("maple", [2])]);
  assert.match(textOfArchived("maple", [2, 5]), /^The user archived maple, so it won't answer your calls in the room, in the messages 2, 5\. Nobody can write to maple until the user brings it back\.$/);
});

test("in a room with only calls of the user nothing changes, and with only calls of bots nothing waits", async (context) => {
  const one = await place(context);
  writeInRoom(one.team().rooms, 1, "@maple look", 10);
  one.archive();
  assert.deepEqual(one.rows("select state from delivery where bot = 1"), [["waiting"]]);
  assert.deepEqual(one.rows("select id from delivery"), [[1]]);
  const other = await place(context);
  other.works(biscuit);
  other.inRoom(biscuit, "@maple look");
  assert.deepEqual(other.waiting(maple), ["@maple look"]);
  other.archive();
  assert.deepEqual([other.waiting(maple), other.team().store.bringBackBot(maple, 20)], [[], { kind: "broughtBack", messagesOfUser: 0 }]);
});

test("the open run of a card ends as with Cancel, and the card stays in its column with the bot", async (context) => {
  const { team, card, startByBot, archive, read, rows, waiting, restart } = await place(context);
  card(maple);
  card(maple);
  assert.equal(startByBot(1, biscuit), "started");
  assert.deepEqual(team().store.waitingOfBot(maple)?.cards, [{ key: "ONE-1", title: "Example", hasOpenRun: true }, { key: "ONE-2", title: "Example", hasOpenRun: false }]);
  const { place: column } = read(1);
  archive();
  assert.deepEqual([read(1).place, read(1).bot, read(2).bot], [column, maple, maple]);
  assert.deepEqual(rows("select state, reason, ended_by from card_run"), [["cancelled", "the user archived the bot", "user"]]);
  assert.equal(waiting(maple).length, 0);
  assert.equal(waiting(biscuit).length, 1);
  await restart();
  assert.deepEqual(rows("select state from card_run"), [["cancelled"]]);
});

// Each way to write to an archived bot, to start it or to give it work.
const ways: readonly [string, string, (world: Place) => unknown][] = [
  ["a message of the user", "botArchived", ({ fromUser }) => fromUser("hello", maple)],
  ["a message of the user to more bots", "botArchived", ({ fromUser }) => fromUser("hello", biscuit, maple)],
  ["a message of a bot", "botArchived", ({ fromBot }) => fromBot(biscuit, "hello", "cedar", "maple")],
  ["a new room", "botArchived", ({ team }) => team().rooms.createRoom({ project: 1, name: "other", members: [biscuit, maple] }, 10).kind],
  ["a member of a room", "botArchived", ({ team }) => (team().rooms.removeMember(1, maple, 10), team().rooms.addMember(1, maple))],
  ["the user gives it a card", "botArchived", ({ change }) => change(2, { kind: "assign", bot: maple } as never)],
  ["a new card", "botArchived", ({ card }) => card(maple).kind],
  ["the user starts its card", "botArchived", ({ startByUser }) => startByUser(1)],
  ["a bot starts its card", "botArchived", ({ startByBot }) => startByBot(1, biscuit)],
  ["a bot starts it", "botArchived", ({ team }) => team().sessions.startRefusal({ session: biscuit, bot: maple, reason: "Work" } as never, 10)?.kind],
  ["a pin", "botArchived", ({ team }) => team().store.pinBot(maple, 10)],
  ["a lead", "leadNotFound", ({ chooseLead }) => chooseLead(biscuit, maple)],
  ["the same name", "nameTaken", ({ team }) => team().store.createBot({ project: 1, name: "maple", agent: "claude", folder: "/work/new", description: "", reusesFolder: false }, 10).kind],
];

test("each way to write to an archived bot, start it or give it work is refused, and nothing waits for it", async (context) => {
  for (const [name, kind, ask] of ways) {
    const world = await place(context);
    world.card(maple);
    world.card(null);
    world.archive();
    const first = world.rows("select id, bot, state from delivery");
    assert.equal(ask(world), kind, name);
    assert.deepEqual(world.rows("select id, bot, state from delivery"), first, name);
  }
});

test("the database refuses an archived bot that is on or pinned", async (context) => {
  const { team, archive, write } = await place(context);
  archive();
  assert.throws(() => team().sessions.begin(maple, "another", 11), /can't open, because it is archived/);
  assert.throws(() => write("update bot set is_on = 1 where id = 1"), /CHECK/);
  assert.throws(() => write("update bot set pinned_ms = 1 where id = 1"), /CHECK/);
});

test("the user and a bot that call an archived one in a room read that it is archived, and everyone leaves it out", async (context) => {
  const { team, archive, inRoom, works, rows } = await place(context);
  works(biscuit);
  archive();
  const { rooms } = team();
  assert.deepEqual(rooms.callsIn(1, "@maple look"), { bots: [], absent: null, archived: ["maple"] });
  assert.deepEqual(rooms.callsIn(1, "@everyone look")?.bots, [biscuit, cedar]);
  assert.equal(rooms.callsIn(1, "@everyone look")?.archived, undefined);
  const saved = inRoom(biscuit, "@maple look");
  assert.deepEqual(saved.kind === "saved" && [saved.mentions, saved.archived, saved.members.map(({ name }) => name)], [[], ["maple"], ["biscuit", "cedar"]]);
  writeInRoom(rooms, 1, "@everyone look", 12);
  assert.deepEqual(rows("select count(*) from delivery where bot = 1"), [[0]]);
});

test("a message without a name after the one of an archived bot calls nobody, and says why", () => {
  const members = [{ bot: 1, name: "maple", isArchived: true } as const, { bot: 2, name: "biscuit" }];
  const message = { author: { kind: "user" }, depth: 0, members } as const;
  assert.deepEqual(callsOf({ ...message, text: "and now?", lastWriter: { bot: 1, absence: "archived" } }), { mentions: [], absent: { bot: 1, because: "archived" } });
  assert.deepEqual(callsOf({ ...message, text: "@biscuit, what did @@maple say?", lastWriter: null }), { mentions: [{ bot: 2, kind: "call" }], absent: null });
});

test("the user can't call an archived bot again, nor send it again a message that ended", async (context) => {
  const { team, archive, write, fromUser } = await place(context);
  writeInRoom(team().rooms, 1, "@maple look", 10);
  fromUser("alone", maple);
  write("insert into mark (text, delivery, kind, sending_ms, arrived_ms) values ('a', 1, 'message', 5, 6), ('b', 2, 'message', 5, 6); update delivery set state = 'failed', arrived_ms = 6, ended_ms = 9, session = 1, mark = iif(id = 1, 'a', 'b'), sending_ms = 5, reason = 'example'; update mention set waits = 0, carried_by = 1");
  write("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 2, 'x', 9, 1, 3); insert into mention (message, bot, position, kind, waits) values (3, 1, 0, 'over the limit', 0)");
  archive();
  const { rooms, inbox, queue } = team();
  assert.deepEqual([rooms.callAgain(1, 11), rooms.callOverLimit(3, maple, 11), inbox.repeat(2, 11)], [{ kind: "botArchived" }, { kind: "botArchived" }, { kind: "botArchived" }]);
  assert.deepEqual([queue.isArchived(maple), queue.isArchived(biscuit)], [true, false]);
});

test("the app writes nothing to an archived bot, also about a card that it had started, and coming back brings no old notice", async (context) => {
  const { team, archive, card, startByBot, startByUser, waiting, rows } = await place(context);
  card(maple);
  card(cedar);
  assert.equal(startByBot(1, biscuit), "started");
  assert.equal(startByUser(2), "started");
  archive(biscuit);
  assert.deepEqual(rows("select state from card_run"), [["open"], ["open"]]);
  assert.equal(team().board.cancelRun(key(1), 1, 12).kind, "cancelled");
  assert.deepEqual(waiting(biscuit), []);
  team().store.bringBackBot(biscuit, 20);
  // The end of any run tells every starter that wasn't told yet.
  assert.equal(team().board.cancelRun(key(2), 2, 21).kind, "cancelled");
  assert.deepEqual(waiting(biscuit), []);
});

test("the bots that an archived one leads answer to the user until it comes back, unless the user chose another", async (context) => {
  const { team, archive, chooseLead } = await place(context);
  const { store } = team();
  const leads = () => store.bots(1).map(({ lead }) => lead.bot);
  chooseLead(biscuit, maple);
  chooseLead(cedar, maple);
  archive();
  assert.deepEqual(leads(), [null, null, null]);
  assert.equal(chooseLead(cedar, biscuit), "chosen");
  store.bringBackBot(maple, 20);
  assert.deepEqual(leads(), [null, maple, biscuit]);
});

test("a second click archives and brings back once", async (context) => {
  const { team, archive, fromBot, waiting } = await place(context);
  fromBot(biscuit, "one", "maple");
  assert.equal(archive().kind, "archived");
  assert.deepEqual(team().store.archiveBot(maple, 99), { kind: "alreadyArchived" });
  assert.deepEqual([team().store.bots(1)[0]?.archivedAtMilliseconds, waiting(biscuit).length], [10, 1]);
  assert.equal(team().store.bringBackBot(maple, 100).kind, "broughtBack");
  assert.equal(team().store.bringBackBot(maple, 101).kind, "notArchived");
});

test("a failure in the middle leaves the bot as it was", async (context) => {
  const { team, archive, fromBot, card, startByBot, write, rows, restart } = await place(context);
  card(maple);
  startByBot(1, biscuit);
  fromBot(biscuit, "one", "maple");
  team().ownReminders.add({ ...reminder, session: maple }, 10);
  write("create trigger stops before update of cancelled_ms on own_reminder begin select raise(abort, 'stopped'); end");
  assert.throws(() => archive(), /stopped/);
  await restart();
  assert.deepEqual([rows("select archived_ms from bot where id = 1"), rows("select state from card_run"), rows("select distinct state from delivery where bot = 1"), rows("select count(*) from delivery where bot = 2")], [[[null]], [["open"]], [["waiting"]], [[0]]]);
});

test("a database of before opens with nobody archived, and a copy keeps who was", async (context) => {
  const root = temporaryFolder(context);
  const older = readMigrations().filter(({ number }) => number < 82);
  createOldTeam(join(root, "old"), older);
  writeIn(join(root, "old", "team.db"), "insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into bot (project, name, agent, folder, description, created_ms, is_on) values (1, 'maple', 'claude', '/work/maple', '', 1, 1)");
  const old = await openTeam({ rules: deliveryRules, folder: join(root, "old"), now: () => 1 });
  context.after(() => old.close());
  assert.deepEqual(old.store.bots(1).map(({ archivedAtMilliseconds, isOn }) => [archivedAtMilliseconds, isOn]), [[null, true]]);
  const { archive, team, folder } = await place(context);
  archive();
  await team().close();
  cpSync(folder, join(root, "copy"), { recursive: true });
  const copy = await openTeam({ rules: deliveryRules, folder: join(root, "copy"), now: () => 1 });
  context.after(() => copy.close());
  assert.deepEqual(copy.store.bots(1).map(({ archivedAtMilliseconds }) => archivedAtMilliseconds), [10, null, null]);
});

test("an archived bot is removed as any other", async (context) => {
  const { team, archive } = await place(context);
  archive();
  assert.equal(team().store.removeBot(maple, 20), "removed");
  assert.deepEqual(team().store.bots(1).map(({ id }) => id), [biscuit, cedar]);
});

test("the user can't turn an archived bot on", async (context) => {
  const world = await deliveringWorld(context, ["maple"]);
  await world.sessions().turnOff(1);
  world.write("update session set ended_ms = 5 where bot = 1 and ended_ms is null");
  const opened = world.terminals.live().length;
  assert.equal(world.team().store.archiveBot(1, 10).kind, "archived");
  assert.deepEqual(await world.sessions().turnOn(1), { kind: "botArchived" });
  assert.equal(world.terminals.live().length, opened);
  world.team().store.bringBackBot(1, 20);
  assert.equal((await world.sessions().turnOn(1)).kind, "turnedOn");
});

test("the routes give each result its answer", async () => {
  const waits = { cards: [{ key: "ONE-1", title: "Example", hasOpenRun: true }], messagesOfUser: 1, otherMessages: 2, questions: 3, reminders: 4 };
  let archived: Archived | ArchiveRefusal = { kind: "archived", ended: waits };
  let back: ReturnType<OpenTeam["store"]["bringBackBot"]> = { kind: "broughtBack", messagesOfUser: 1 };
  const team = { waitingOf: (bot: number) => (bot === 7 ? waits : null), archive: async () => archived, bringBack: async () => back };
  const routes = teamRoutes(team as never, {} as never);
  const send = async (action: string, id = "7") => {
    const route = routes.find(({ pattern }) => pattern === `/api/team/bots/:id/${action}`) ?? assert.fail(action);
    const { status, body } = (await route.answer({ parameters: { id }, body: undefined } as never)) as Answer;
    return [status, (body as { error?: { code: string } } | undefined)?.error?.code ?? body];
  };
  assert.deepEqual([await send("waiting"), await send("waiting", "8"), await send("waiting", "x")], [[200, waits], [404, "bot_not_found"], [404, "bot_not_found"]]);
  assert.deepEqual(await send("archive"), [200, { ended: waits }]);
  archived = { kind: "alreadyArchived" };
  assert.deepEqual(await send("archive"), [200, { ended: null }]);
  for (const [kind, code] of [["botIsOn", "bot_is_on"], ["stillClosing", "still_closing"], ["beingRemoved", "being_removed"], ["modelChanging", "model_changing"], ["messageBeingSent", "message_being_sent"], ["turnBeingRead", "turn_being_read"]] as const) {
    archived = { kind };
    assert.deepEqual(await send("archive"), [409, code]);
  }
  assert.deepEqual(await send("bring-back"), [200, { messagesOfUser: 1 }]);
  back = { kind: "notFound" };
  assert.deepEqual(await send("bring-back"), [404, "bot_not_found"]);
});

test("a bot reads that the other is archived, and no command archives or brings back", async (context) => {
  const { team, archive } = await place(context);
  archive();
  const { store, board, notes, rooms } = team();
  const run = createTeamCommand({ team: command, store, board, notes, results: resultsOf(board), starts: startsOf(board), worktrees: noWorktrees, looks: knownLooks, usage: noUsage, rooms, now: () => 11 });
  const caller = Promise.resolve({ kind: "bot", session: biscuit } as never);
  const sent = await run(caller, { kind: "message", to: ["maple"], text: "hello" });
  assert.deepEqual(sent, { kind: "refused", reason: "maple is archived, so it receives no messages. Only the user can bring it back. Nothing was saved." });
  for (const words of [["archive", "maple"], ["bring-back", "maple"], ["unarchive", "maple"]]) assert.equal(actionOf(words), null, words.join(" "));
});

test("an archived bot isn't in the lists of the commands nor in the members of a room, and is there again when it comes back", async (context) => {
  const { team, archive } = await place(context);
  const { store, board, notes, rooms, roomsPage } = team();
  const run = createTeamCommand({ team: command, store, board, notes, results: resultsOf(board), starts: startsOf(board), worktrees: noWorktrees, looks: knownLooks, usage: noUsage, rooms, now: () => 11 });
  const caller = Promise.resolve({ kind: "bot", session: biscuit } as never);
  const shown = async () => {
    const [beside, roles] = [await run(caller, { kind: "bots" }), await run(caller, { kind: "showTeam" })];
    assert.ok(beside.kind === "bots" && roles.kind === "team");
    return { beside: beside.bots.map(({ name }) => name), roles: roles.bots.map(({ name }) => name), members: roomsPage.summaries().map(({ members }) => members) };
  };
  const all = { beside: ["maple", "cedar"], roles: ["maple", "biscuit", "cedar"], members: [[maple, biscuit, cedar]] };
  assert.deepEqual(await shown(), all);
  archive();
  assert.deepEqual(await shown(), { beside: ["cedar"], roles: ["biscuit", "cedar"], members: [[biscuit, cedar]] });
  store.bringBackBot(maple, 20);
  assert.deepEqual(await shown(), all);
});

const ids = (some: readonly { readonly id: number }[]) => some.map(({ id }) => id);

test("the page offers no archived bot to choose, except the one that a card already has", () => {
  const bots = [{ id: maple, archivedAtMilliseconds: 5 }, { id: biscuit }, { id: cedar, archivedAtMilliseconds: 6 }];
  assert.deepEqual([ids(notArchivedOf(bots)), ids(choicesWith(bots, maple)), ids(choicesWith(bots, null))], [[biscuit], [maple, biscuit], [biscuit]]);
});

test("the queue ends a message that waits, or that waits for another try, and leaves one in doubt", () => {
  const delivery = { id: 1, room: null, author: { kind: "bot", bot: 2 }, state: "waiting", session: null, marks: [], reason: null, arrivedAtMilliseconds: null, endedAtMilliseconds: null, retries: { tries: 0, nextAtMilliseconds: null, permanentFailures: 0, unknownSinceMilliseconds: null }, limit: null } as never as Parameters<typeof deliveryRules.botArchived>[0];
  assert.deepEqual(deliveryRules.botArchived(delivery, 5)?.delivery.state, "cancelled");
  assert.equal(deliveryRules.botArchived({ ...delivery, state: "unconfirmed" }, 5), null);
  assert.equal(afterEvent({ ...delivery, state: "arrived", retries: { ...delivery.retries, tries: 1, nextAtMilliseconds: 50 } }, { kind: "botArchived" }, 5)?.delivery.state, "failed");
});
