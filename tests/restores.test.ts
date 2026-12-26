import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { RestoredLineView, RestoreView } from "../contract/restores.ts";
import type { BotView } from "../contract/team.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createTeamRestores } from "../server/core/team/restores.ts";
import { closeRestore, sendRestored } from "../web/team/requests.ts";
import { createRestoredList, noticeText, type RestoredList, restoredText, restoreTitle, sendRestoredText, teamKey } from "../web/team/restored.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const known = readMigrations();
const people = `
  insert into project (name, card_prefix) values ('one', 'ONE');
  insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '/a', 1), (1, 'bay', 'claude', '/b', 1);
  insert into session (bot, opened_ms) values (1, 1), (2, 1);`;
const messages = `
  insert into message (project, author, author_bot, text, created_ms) values (1, 'user', null, 'first', 1), (1, 'bot', 2, 'second', 2), (1, 'user', null, 'going', 3), (1, 'user', null, 'old doubt', 4), (1, 'user', null, 'done', 5);
  insert into delivery (message, project, bot) values (1, 1, 1), (2, 1, 1), (3, 1, 1), (4, 1, 2), (5, 1, 1);
  insert into mark (text, delivery, kind, sending_ms) values ('m3', 3, 'message', 1), ('m4', 4, 'message', 1);
  update delivery set session = bot, mark = 'm' || id, sending_ms = 1, state = case id when 3 then 'sending' else 'unconfirmed' end where id in (3, 4);
  update delivery set state = 'cancelled', ended_ms = 1 where id = 5;`;
const asCopy = "update team set is_copy = 1";

async function teamWith(context: TestContext, sql: string, time = 9) {
  const folder = join(temporaryFolder(context), "team");
  const path = join(folder, "team.db");
  const open = async (now = time, migrations = known) => {
    const team = await openTeam({ rules: deliveryRules, folder, now: () => now, migrations });
    context.after(() => team.close().catch(() => undefined));
    let changes = 0;
    return { ...team, restored: createTeamRestores({ store: team.restores, onChange: () => (changes += 1), now: () => now }), changes: () => changes };
  };
  await (await open()).close();
  writeIn(path, sql);
  return { folder, path, open };
}

test("a restored copy counts only what it changed, once, and sends nothing", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const team = await open();
  assert.deepEqual(team.restored.list(), [{ id: 1, restoredAtMilliseconds: 9, cancelled: 2, inDoubt: 1, cancelledRuns: 0, isSeen: false }]);
  assert.deepEqual(team.restored.part(1, null)?.messages.map(({ text, outcome, authorName, cannotSendBecause, now }) => [text, outcome, authorName, cannotSendBecause, now.state]), [
    ["going", "inDoubt", null, "inDoubt", "unconfirmed"],
    ["second", "cancelled", "bay", null, "cancelled"],
    ["first", "cancelled", null, null, "cancelled"],
  ]);
  assert.deepEqual(rowsIn(path, "select count(*) from delivery where state = 'waiting'"), [[0]]);
  await team.close();
  const again = await open(20);
  assert.equal(again.restored.list().length, 1);
});

test("a copy with nothing open is saved and gives no notice", async (context) => {
  const { path, open } = await teamWith(context, `${people}${asCopy}`);
  assert.deepEqual((await open()).restored.list(), []);
  assert.deepEqual(rowsIn(path, "select restored_ms, seen_ms from restore"), [[9, null]]);
});

test("a copy of an older version is migrated first, and a failure after that keeps the notice for the next start", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const path = createOldTeam(folder, known.slice(0, known.findIndex(({ sql }) => sql.includes("create table restore "))));
  writeIn(path, `${people}${messages}${asCopy}; create trigger broken before update of id on team begin select raise(abort, 'stopped'); end;`);
  await assert.rejects(openTeam({ rules: deliveryRules, folder, now: () => 9 }), /stopped/);
  assert.deepEqual(rowsIn(path, "pragma user_version"), [[known.length]]);
  assert.deepEqual([rowsIn(path, "select * from restore"), rowsIn(path, "select * from restored_delivery"), rowsIn(path, "select count(*) from delivery where state = 'waiting'"), rowsIn(path, "select is_copy from team")], [[], [], [[2]], [[1]]]);
  writeIn(path, "drop trigger broken");
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 12 });
  context.after(team.close);
  assert.deepEqual(team.restores.restores(), [{ id: 1, restoredAtMilliseconds: 12, cancelled: 2, inDoubt: 1, cancelledRuns: 0, isSeen: false }]);
});

test("two presses make one new delivery, and the list shows what happened to it, without a second send", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const { restored, changes } = await open();
  assert.deepEqual([restored.send(2), restored.send(2), changes()], ["sent", "sent", 2]);
  assert.deepEqual(rowsIn(path, "select message, bot, state from delivery where id > 5"), [[2, 1, "waiting"]]);
  const line = () => restored.part(1, null)?.messages.find(({ delivery }) => delivery === 2);
  assert.deepEqual([line()?.now, line()?.cannotSendBecause], [{ state: "waiting", reason: null }, "alreadySent"]);
  writeIn(path, "insert into mark (text, delivery, kind, sending_ms) values ('m6', 6, 'message', 9)");
  for (const state of ["cancelled", "failed"]) {
    writeIn(path, `update delivery set state = '${state}', session = 1, mark = 'm6', sending_ms = 9, reason = 'example', reason_detail = 'more', ended_ms = 10 where id = 6`);
    assert.deepEqual([line()?.now, line()?.cannotSendBecause, restored.send(2)], [{ state, reason: "example: more" }, "alreadySent", "sent"]);
  }
  assert.deepEqual(rowsIn(path, "select count(*) from delivery"), [[6]]);
});

test("a message sent again from the list of the bot is followed to its last delivery", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const { restored, queue } = await open();
  restored.send(1);
  writeIn(path, "insert into session (bot, opened_ms) values (1, 9); insert into mark (text, delivery, kind, sending_ms) values ('m6', 6, 'message', 9); update delivery set state = 'unconfirmed', session = 3, mark = 'm6', sending_ms = 9 where id = 6");
  const sendAgain = (delivery: number) => queue.change(delivery, (saved, time) => afterEvent(saved, { kind: "sentAgain", isKnown: false }, time), 10);
  [6, 3].forEach(sendAgain);
  const shown = () => restored.part(1, null)?.messages.map((line) => [line.delivery, line.now.state, line.cannotSendBecause, restoredText(line, now).notes]);
  const sent = ["waiting", "alreadySent", ["You sent it again."]];
  assert.deepEqual(shown(), [[3, ...sent], [2, "cancelled", null, []], [1, ...sent]]);
});

test("a message for two bots, sent again to one of them, can still be sent to the other", async (context) => {
  const { open } = await teamWith(context, `${people}
    insert into message (project, author, text, created_ms) values (1, 'user', 'for both', 1);
    insert into delivery (message, project, bot) values (1, 1, 1), (1, 1, 2);${asCopy}`);
  const { restored } = await open();
  restored.send(1);
  assert.deepEqual(restored.part(1, null)?.messages.map(({ bot, now: { state }, cannotSendBecause }) => [bot, state, cannotSendBecause]), [["bay", "cancelled", null], ["ant", "waiting", "alreadySent"]]);
});

test("a call of a room keeps its own state when the same message calls the bot again", async (context) => {
  const { path, open } = await teamWith(context, `${people}
    insert into room (project, name, created_ms) values (1, 'plans', 1);
    insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 0, 0, 0);
    insert into message (project, author, text, created_ms, room) values (1, 'user', '@ant x', 1, 1);
    insert into delivery (message, project, bot, room) values (1, 1, 1, 1);${asCopy}`);
  const { restored } = await open();
  writeIn(path, "insert into delivery (message, project, bot, room) values (1, 1, 1, 1)");
  assert.deepEqual(restored.part(1, null)?.messages.map(({ now: { state }, cannotSendBecause }) => [state, cannotSendBecause]), [["cancelled", null]]);
});

test("a failure while a message is sent again saves nothing", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}; create trigger broken before update of sent_again on restored_delivery begin select raise(abort, 'stopped'); end;`);
  const { restored } = await open();
  assert.throws(() => restored.send(1), /stopped/);
  assert.deepEqual(rowsIn(path, "select count(*) from delivery"), [[5]]);
});

test("what is in doubt, a message that the copy didn't cancel and a removed bot can't be sent again from the list", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const { restored } = await open();
  assert.deepEqual([3, 4, 5, 99].map(restored.send), ["notFound", "notFound", "notFound", "notFound"]);
  for (const column of ["removing_ms", "removed_ms"]) {
    writeIn(path, `update bot set removing_ms = null; update bot set ${column} = 9 where id = 1`);
    assert.deepEqual([restored.send(1), restored.part(1, null)?.messages[1]?.cannotSendBecause], ["botRemoved", "botRemoved"]);
  }
  writeIn(path, "update bot set removed_ms = null, is_on = 0, archived_ms = 9 where id = 1");
  assert.deepEqual([restored.send(1), restored.part(1, null)?.messages[1]?.cannotSendBecause], ["botArchived", "botArchived"]);
  assert.deepEqual(rowsIn(path, "select count(*) from delivery"), [[5]]);
});

const inRoom = `${people}
  insert into room (project, name, created_ms) values (1, 'plans', 1);
  insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 0, 0, 0);
  insert into message (project, author, text, created_ms, room) values (1, 'user', '@ant x', 1, 1);
  insert into delivery (message, project, bot, room) values (1, 1, 1, 1);
  insert into mention (message, bot, position, kind, waits, passed_ms) values (1, 1, 0, 'call', 1, 5);`;

test("a call of a room goes again once, with a place at the end of the line, and the list follows it", async (context) => {
  const { path, open } = await teamWith(context, `${inRoom}${asCopy}`);
  const { restored } = await open();
  const shown = () => restored.part(1, null)?.messages.map(({ room, now, cannotSendBecause }) => [room, now.state, cannotSendBecause]);
  assert.deepEqual([restored.list()[0]?.cancelled, shown()], [1, [["plans", "cancelled", null]]]);
  assert.deepEqual([restored.send(1), restored.send(1)], ["sent", "sent"]);
  assert.deepEqual(shown(), [["plans", "waiting", "alreadySent"]]);
  assert.deepEqual(rowsIn(path, "select state, message, room from delivery"), [["cancelled", 1, 1], ["waiting", 1, 1]]);
  const [[waits, made, passed] = []] = rowsIn(path, "select waits, made_ms, passed_ms from mention") as readonly (readonly unknown[])[];
  assert.deepEqual([waits, typeof made, passed], [1, "number", null]);
});

test("a call of a room that can't go again says why, and saves nothing", async (context) => {
  const { path, open } = await teamWith(context, `${inRoom}${asCopy}`);
  const { restored } = await open();
  const why = () => restored.part(1, null)?.messages[0]?.cannotSendBecause;
  writeIn(path, "insert into message (project, author, text, created_ms, room) values (1, 'user', '@ant y', 1, 1); insert into delivery (message, project, bot, room) values (2, 1, 1, 1); insert into mention (message, bot, position, kind, waits) values (2, 1, 0, 'call', 1)");
  assert.equal(restored.send(1), "anotherCallOpen");
  writeIn(path, "delete from mention where message = 2; delete from delivery where id = 2; delete from member");
  assert.deepEqual([restored.send(1), why()], ["notInRoom", "leftRoom"]);
  writeIn(path, "insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 0, 0, 0); update room set removed_ms = 9");
  assert.deepEqual([restored.send(1), why()], ["notInRoom", "roomRemoved"]);
  assert.deepEqual(rowsIn(path, "select waits from mention"), [[0]]);
});

test("a call that a failed turn carried before the copy goes again, unless the user made it again in the room", async (context) => {
  const failed = "insert into mark (text, delivery, kind, sending_ms) values ('old', 1, 'message', 1); update delivery set state = 'failed', session = 1, mark = 'old', sending_ms = 1, ended_ms = 2; update mention set carried_by = 1; insert into delivery (message, project, bot, room) values (1, 1, 1, 1);";
  for (const isAgain of [false, true]) {
    const { path, open } = await teamWith(context, `${inRoom}${failed}${asCopy}`);
    const { restored } = await open();
    if (isAgain) writeIn(path, "update delivery set state = 'finished' where id = 1");
    assert.equal(restored.send(2), isAgain ? "calledAgain" : "sent");
  }
});

const mixed = `
  insert into room (project, name, created_ms) values (1, 'other', 1);
  insert into message (project, author, author_bot, text, created_ms) values (1, 'bot', 1, 'direct', 2), (1, 'app', null, 'of the app', 3);
  insert into delivery (message, project, bot) values (2, 1, 2), (3, 1, 2);`;

test("each message of a restored copy says its own room and author, once", async (context) => {
  const { open } = await teamWith(context, `${inRoom}${mixed}insert into member (room, project, bot, position, joined_after, seen) values (2, 1, 1, 0, 0, 0), (2, 1, 2, 1, 0, 0);${asCopy}`);
  const { restored } = await open();
  assert.deepEqual(restored.part(1, null)?.messages.map(({ text, author, room, bot }) => [text, author, room, bot]), [["of the app", "app", null, "bay"], ["direct", "bot", null, "bay"], ["@ant x", "user", "plans", "ant"]]);
});

test("a direct message of a restored copy goes to its own bot, also with a call of a room and a removed bot in the copy", async (context) => {
  const { path, open } = await teamWith(context, `${inRoom}${mixed}${asCopy}`);
  const { restored } = await open();
  writeIn(path, "update bot set removed_ms = 9 where id = 1");
  assert.equal(restored.send(2), "sent");
  assert.deepEqual(rowsIn(path, "select message, bot, room from delivery where state = 'waiting'"), [[2, 2, null]]);
});

test("each restore has its notice, and closing one keeps the other and both lists", async (context) => {
  const { path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const first = await open(9);
  first.restored.send(1);
  await first.close();
  writeIn(path, asCopy);
  const { restored, changes } = await open(20);
  assert.deepEqual(restored.list().map(({ id, cancelled, inDoubt, isSeen }) => [id, cancelled, inDoubt, isSeen]), [[2, 1, 0, false], [1, 2, 1, false]]);
  assert.deepEqual([restored.close(1), restored.close(9), changes()], [true, false, 1]);
  assert.deepEqual(restored.list().map(({ id, isSeen }) => [id, isSeen]), [[2, false], [1, true]]);
  assert.equal(restored.part(1, null)?.messages.length, 3);
  assert.deepEqual(restored.part(2, null)?.messages.map(({ delivery, cannotSendBecause }) => [delivery, cannotSendBecause]), [[6, null]]);
  const inFirst = () => restored.part(1, null)?.messages.at(-1);
  assert.deepEqual([inFirst()?.cannotSendBecause, restored.send(1)], ["inLaterCopy", "sent"]);
  restored.send(6);
  assert.deepEqual([inFirst()?.cannotSendBecause, inFirst()?.now.state], ["alreadySent", "waiting"]);
  assert.deepEqual(rowsIn(path, "select count(*) from delivery"), [[7]]);
});

test("a copy made before a message was sent again offers it once more", async (context) => {
  const { folder, path, open } = await teamWith(context, `${people}${messages}${asCopy}`);
  const team = await open();
  await team.store.copyDaily("2026-12-24");
  team.restored.send(1);
  await team.close();
  copyFileSync(join(folder, "copies", "team-2026-12-24.db"), path);
  const { restored } = await open(20);
  assert.equal(restored.part(1, null)?.messages.at(-1)?.cannotSendBecause, null);
});

test("hundreds of messages come in parts, without a repeated or a lost one", async (context) => {
  const { open } = await teamWith(context, `${people}
    insert into message (project, author, text, created_ms) with recursive n (i) as (select 1 union all select i + 1 from n where i < 220) select 1, 'user', 'm' || i, i from n;
    insert into delivery (message, project, bot) select id, 1, 1 from message;${asCopy}`);
  const { restored } = await open();
  const lists: RestoredList[] = [];
  const ask = async (path: string) => {
    const before = new URL(path, "http://x").searchParams.get("before");
    return Response.json(restored.part(1, before === null ? null : Number(before)));
  };
  const list = createRestoredList(ask, 1, (next) => lists.push(next));
  for (const count of [50, 100, 150, 200, 220]) {
    await list.more();
    assert.deepEqual([lists.at(-1)?.messages.length, lists.at(-1)?.hasMore], [count, count < 220]);
  }
  assert.deepEqual(lists.at(-1)?.messages.map(({ delivery }) => delivery), Array.from({ length: 220 }, (_, index) => 220 - index));
  restored.send(120);
  await Promise.all([list.refresh(), list.refresh()]);
  assert.deepEqual([lists.length, lists.at(-1)?.messages.length, lists.at(-1)?.messages.find(({ delivery }) => delivery === 120)?.now.state], [6, 220, "waiting"]);
  assert.equal(restored.part(7, null), null);
});

test("a list that can't be read keeps what it had and can be tried again", async () => {
  const lists: RestoredList[] = [];
  let isBroken = false;
  const list = createRestoredList(async () => (isBroken ? new Response(null, { status: 500 }) : Response.json({ messages: [line], hasMore: true })), 1, (next) => lists.push(next));
  await list.more();
  isBroken = true;
  await list.more();
  assert.deepEqual([lists.at(-1)?.messages.length, lists.at(-1)?.problem], [1, "The list couldn't be read. Try again."]);
  isBroken = false;
  await list.more();
  assert.deepEqual([lists.at(-1)?.messages.length, lists.at(-1)?.problem], [2, null]);
});

const now = new Date(2026, 0, 5, 14, 0).getTime();
const restore: RestoreView = { id: 1, restoredAtMilliseconds: now, cancelled: 2, inDoubt: 1, cancelledRuns: 0, isSeen: false };
const line: RestoredLineView = { delivery: 1, outcome: "cancelled", author: "user", authorName: null, bot: "ant", botId: 1, room: null, text: "x", createdAtMilliseconds: now, now: { state: "cancelled", reason: "restored from a copy, may have been sent" }, isSentAgain: false, cannotSendBecause: null };
const plain = (text: string) => text.replaceAll("\u202f", " ");

test("the notice says how many were cancelled and how many are in doubt", () => {
  assert.equal(plain(noticeText(restore, now)), "Copy restored at 14:00: 2 messages cancelled, 1 message in doubt. The app didn't send them again. They may have gone out after the copy was made.");
  assert.equal(plain(restoreTitle({ ...restore, cancelled: 1, inDoubt: 0 }, now)), "Copy restored at 14:00: 1 message cancelled");
});

test("each message of a restored copy says its state and what the user can do", () => {
  const notes = (change: Partial<RestoredLineView>) => restoredText({ ...line, ...change }, now).notes;
  assert.deepEqual(notes({}), []);
  assert.equal(plain(restoredText({ ...line, author: "bot", authorName: "bay", room: "plans" }, now).title), "bay to ant in plans · 14:00");
  assert.deepEqual(notes({ cannotSendBecause: "botRemoved" }), ["This bot was removed."]);
  assert.deepEqual(notes({ cannotSendBecause: "botArchived" }), ["This bot is archived."]);
  assert.deepEqual(notes({ cannotSendBecause: "leftRoom" }), ["The bot isn't in this room anymore."]);
  assert.deepEqual(notes({ outcome: "inDoubt", cannotSendBecause: "inDoubt", now: { state: "unconfirmed", reason: null } }), ["It is in the list of the bot, where you can send it again or cancel it."]);
  assert.deepEqual(notes({ isSentAgain: true, cannotSendBecause: "alreadySent", now: { state: "waiting", reason: null } }), ["You sent it again."]);
  assert.deepEqual(notes({ isSentAgain: true, cannotSendBecause: "alreadySent", now: { state: "failed", reason: "example" } }), ["You sent it again.", "Write to the bot if it still needs this message.", "Reason: example"]);
});

const ant: BotView = { id: 1, project: 1, name: "ant", agent: "claude", folder: "/a", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: "t1", background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null };
const off: BotView = { ...ant, state: { kind: "off", reason: null }, address: null };

test("sending a restored message again warns that it can arrive twice, and follows what happens to the bot", () => {
  assert.match(sendRestoredText(ant), /receives it twice\.$/);
  assert.match(sendRestoredText(off), /twice\. ant is off, so the message waits until you turn it on\.$/);
  assert.match(sendRestoredText(null), /^This bot was removed/);
});

const keyOf = (state: "waiting" | "sending", tries: number, bot = ant) => teamKey({ bots: [bot], queue: { pause: null, bots: [{ bot: 1, waiting: 1, box: null, stoppedByFailures: null, deliveries: [{ id: 1, message: 1, author: { kind: "user" }, roomName: null, text: "x", createdAtMilliseconds: 1, state, waitsBecause: null, reason: null, tries, nextTryAtMilliseconds: null, waysOut: [] }] }] } });

test("the list is read again only when a delivery or a bot changes", () => {
  assert.equal(keyOf("waiting", 0), keyOf("waiting", 1));
  assert.notEqual(keyOf("waiting", 0), keyOf("sending", 0));
  assert.notEqual(keyOf("waiting", 0), keyOf("waiting", 0, off));
});

test("false hc: the server shows a restored copy with 2 cancelled and 1 in doubt, and sends one again only after the warning", async (context) => {
  const session = fakeSession(context);
  const folder = join(session.folder, "team");
  mkdirSync(folder, { mode: 0o700 });
  await (await openTeam({ rules: deliveryRules, folder, now: () => 1 })).close();
  writeIn(join(folder, "team.db"), `${people}${messages}${asCopy}`);
  const server = await run(context, session, { team: { folder } });
  const ask = (path: string, body?: unknown) => fetch(`${server.origin}${path}`, { headers: { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" }, ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }) });
  const team = () => {
    const state = server.states.at(-1)?.team;
    return state?.kind === "ready" ? state : null;
  };
  await until(() => team()?.restores.length === 1);
  assert.deepEqual([team()?.restores[0]?.cancelled, team()?.restores[0]?.inDoubt, team()?.queue.bots[0]?.waiting], [2, 1, 0]);
  const statuses = await Promise.all([ask("/api/team/restores/1/messages"), ask("/api/team/restores/1/messages?before=x"), ask("/api/team/restores/2/messages"), ask("/api/team/restored-messages/1/send-again", {}), ask("/api/team/restored-messages/3/send-again", { mayArriveTwice: true })]);
  assert.deepEqual(statuses.map(({ status }) => status), [200, 400, 404, 400, 404]);
  const done = { kind: "done", answer: null };
  assert.deepEqual([await sendRestored(ask, 1), await sendRestored(ask, 1), await closeRestore(ask, 1)], [done, done, done]);
  await until(() => team()?.restores[0]?.isSeen === true && team()?.queue.bots[0]?.waiting === 1);
});
