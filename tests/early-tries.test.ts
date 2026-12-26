import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before, type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import type { EarlyPlace } from "../server/core/ports/conversations.ts";
import type { Delivery } from "../server/core/ports/deliveries.ts";
import type { EarlyReading } from "../server/core/ports/early-tries.ts";
import { afterEvent, type DeliveryEvent } from "../server/core/team/delivery.ts";
import { afterEarlyReading, afterEarlySend, chooseEarly } from "../server/core/team/early-tries.ts";
import { chooseDelivery, deliveryRules, type Seen } from "../server/core/team/queue.ts";
import type { Turn } from "../server/core/team/turn.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const seen: Seen = { session: 1, isReady: true, hasTypedText: false, terminal: null, status: "idle" };
const finished: Turn = { kind: "finished", answer: "ready" };
const stopped: Turn = { kind: "stopped" };
const forNow: Turn = { kind: "failed", reason: "Example", isTemporary: true };
const working = { kind: "working" } as const;
const ended = { kind: "ended" } as const;
const idleSince = (sinceMilliseconds: number) => ({ kind: "idle", sinceMilliseconds }) as const;
const at = (place: EarlyPlace["kind"], terminal: EarlyReading["terminal"] = working): EarlyReading => ({ place: { kind: place }, terminal });

type Restarts = { readonly restarts: boolean };

// The migrations take seconds on a slow disk, so each test copies one team that was made before.
const made = join(mkdtempSync(join(tmpdir(), "early-tries-")), "team");
after(() => rmSync(join(made, ".."), { recursive: true }));

before(async () => {
  const team = await openTeam({ rules: deliveryRules, folder: made, now: () => 1 });
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "biscuit"].forEach((name, index) => {
    const folder = join(made, "..", name);
    mkdirSync(folder);
    team.store.createBot({ project: 1, name, agent: "claude", folder, description: "", reusesFolder: false }, 1);
    team.sessions.begin(index + 1, `conversation ${name}`, 1);
  });
  await team.close();
});

// The first message works in session 1 with the mark "one". With `restarts`, the server stops and starts after each step.
async function world(context: TestContext, { restarts }: Restarts = { restarts: false }) {
  const folder = join(temporaryFolder(context), "team");
  cpSync(made, folder, { recursive: true });
  const path = join(folder, "team.db");
  let team: OpenTeam = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(() => team.close());
  const restart = async () => {
    await team.close();
    team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  };
  const step = async <Value>(run: () => Value): Promise<Value> => {
    const value = run();
    if (restarts) await restart();
    return value;
  };
  const rows = (sql: string) => rowsIn(path, sql) as readonly (readonly unknown[])[];
  const change = (delivery: number, event: DeliveryEvent, now: number, reading?: EarlyReading) =>
    step(() => team.queue.change(delivery, (saved, time) => afterEvent(saved, event, time), now, reading && ((early, joined, time) => afterEarlyReading(early, joined, reading, time))));
  const claim = (mark: string, now: number, session = 1) => step(() => team.queue.claim(1, (line) => chooseDelivery(line, { ...seen, session }, mark, now), now));
  const fromUser = (text: string, now = 1) => team.queue.saveUserMessage({ project: 1, to: [1], text }, now);
  fromUser("first");
  await claim("one", 1);
  await change(1, { kind: "markFound", mark: "one" }, 2);
  return {
    path, folder, rows, change, claim, fromUser, restart, team: () => team,
    fromBot: () => team.store.saveMessage({ session: 2, to: ["maple"], text: "from a bot" }, 3),
    send: (mark = "two", now = 10) => step(() => team.queue.openEarly(1, mark, (line) => chooseEarly(line, now), now)),
    read: (reading: EarlyReading, now: number) => step(() => team.queue.changeEarly(1, (early, joined, time) => afterEarlyReading(early, joined, reading, time), now)),
    endFirst: (turn: Turn, reading: EarlyReading, now = 20) => change(1, { kind: "turnRead", mark: "one", turn }, now, reading),
    states: () => rows("select state, reason from delivery order by id"),
    tries: () => rows("select mark, entered_ms, outcome, ended_ms from early_try order by sending_ms"),
  };
}

const each = (name: string, run: (context: TestContext, restarts: Restarts) => Promise<void>) => {
  test(name, (context) => run(context, { restarts: false }));
  test(`${name}, with a restart after each step`, (context) => run(context, { restarts: true }));
};

each("a message that entered the turn ends with it, in the same way and without an answer", async (context, restarts) => {
  for (const [turn, state, reason] of [[finished, "finished", null], [stopped, "interrupted", "stopped"]] as const) {
    const { fromUser, send, read, endFirst, states, tries, rows, claim } = await world(context, restarts);
    fromUser("second");
    const letter = await send();
    assert.match(letter?.text ?? "", /^<guild id="two" from="user">\nsecond\n<\/guild>$/);
    assert.deepEqual([states(), tries()], [[["arrived", null], ["waiting", null]], [["two", null, null, null]]]);
    await read(at("enteredTurn"), 12);
    assert.deepEqual([states()[1], tries(), await claim("three", 13)], [["waiting", null], [["two", 12, null, null]], null]);
    await endFirst(turn, at("enteredTurn"));
    assert.deepEqual([states(), tries()], [[[state, reason], [state, reason]], [["two", 12, "entered", 20]]]);
    assert.deepEqual(rows("select session, mark, sending_ms, arrived_ms, ended_ms, answer from delivery where id = 2"), [[1, "two", 10, 12, 20, null]]);
    assert.equal(rows("select count(*) from message where author = 'bot'")[0]?.[0], turn === finished ? 1 : 0);
  }
});

each("one reading that shows the end of the turn and the message in it ends both", async (context, restarts) => {
  const { fromUser, send, endFirst, states } = await world(context, restarts);
  fromUser("second");
  await send();
  await endFirst(finished, at("enteredTurn"));
  assert.deepEqual(states(), [["finished", null], ["finished", null]]);
});

each("a message that began the next turn has its own turn and end, also after a Stop", async (context, restarts) => {
  for (const [turn, state] of [[finished, "finished"], [stopped, "interrupted"]] as const) {
    const { fromUser, send, read, endFirst, change, states, tries, rows } = await world(context, restarts);
    fromUser("second");
    await send();
    await read(at("beganTurn"), 15);
    assert.deepEqual([states().map(([one]) => one), tries()[0]?.[2]], [["arrived", "waiting"], null]);
    await endFirst(turn, at("beganTurn"));
    assert.deepEqual([states().map(([one]) => one), tries()], [[state, "arrived"], [["two", null, "began a turn", 20]]]);
    await change(2, { kind: "turnRead", mark: "two", turn: { kind: "finished", answer: "second answer" } }, 30);
    assert.deepEqual(states()[1], ["finished", null]);
    assert.deepEqual(rows("select text from message join delivery on delivery.answer = message.id where delivery.id = 2"), [["second answer"]]);
  }
});

each("a refused send leaves the message in the queue, and it goes later with another mark", async (context, restarts) => {
  const { fromUser, send, team, states, tries, endFirst, claim, rows } = await world(context, restarts);
  fromUser("second");
  await send();
  const refuse = (mark: string) => team().queue.changeEarly(1, (early, _joined, now) => afterEarlySend(early, mark, { kind: "refused", reason: "notIdle" }, now), 11);
  assert.equal(refuse("other"), null);
  assert.equal(refuse("two")?.outcome, "refused");
  assert.deepEqual([states()[1], tries()], [["waiting", "the agent wasn't idle"], [["two", null, "refused", 11]]]);
  assert.equal(await send("three", 5010), null, "the same wait of any refused send");
  await endFirst(finished, at("notKnown"), 5011);
  assert.equal((await claim("four", 5012))?.delivery.id, 2);
  assert.deepEqual(rows("select text, refused_ms from mark where delivery = 2 order by sending_ms"), [["two", 11], ["four", null]]);
});

each("only a terminal that surely ended gives back a message that never left the line of the agent", async (context, restarts) => {
  const { fromUser, send, read, endFirst, states, tries } = await world(context, restarts);
  fromUser("second");
  await send();
  await endFirst(finished, at("waitsInAgent"));
  assert.deepEqual([states()[1], tries()[0]?.[2]], [["waiting", null], null]);
  for (const terminal of [working, { kind: "unknown" } as const]) assert.equal(await read(at("waitsInAgent", terminal), 1_000_000), null);
  await read(at("waitsInAgent", ended), 1_000_001);
  assert.deepEqual([states()[1], tries()], [["waiting", null], [["two", null, "never entered", 1_000_001]]]);

  const both = await world(context, restarts);
  both.fromUser("second");
  await both.send();
  await both.change(1, { kind: "terminalEnded", mark: "one", turn: { kind: "open" } }, 20, at("waitsInAgent", ended));
  assert.deepEqual(both.states(), [["interrupted", "the terminal ended"], ["waiting", null]]);
  assert.equal(await both.change(2, { kind: "cancelled", by: "user" }, 21).then((saved) => saved?.delivery.state), "cancelled", "it is a message as any other again");
});

each("without a line in the conversation, the message is in doubt 20 seconds after the end of the turn, and that closes the way in this session", async (context, restarts) => {
  const { fromUser, send, read, endFirst, states, tries, team, claim, change, rows } = await world(context, restarts);
  fromUser("second");
  await send();
  assert.equal(await read(at("notKnown"), 1_000_000), null, "the turn is still open");
  await endFirst(finished, at("notKnown"), 1_000_000);
  assert.equal(await read(at("notKnown"), 1_019_999), null);
  assert.equal(team().queue.isEarlyClosed(1), false);
  await read(at("notKnown"), 1_020_000);
  assert.deepEqual([states()[1], tries()[0]?.[2], team().queue.isEarlyClosed(1)], [["unconfirmed", "no proof that it arrived"], "not known", true]);
  fromUser("third");
  assert.equal(await claim("three", 2_000_000), null, "never sent again by itself, and nothing passes");
  await change(2, { kind: "markFound", mark: "two" }, 2_000_001);
  assert.deepEqual(states()[1], ["arrived", null]);
  assert.equal(await send("four", 2_000_002), null, "the way is closed");
  team().sessions.end(1, 2_000_003, null);
  team().sessions.begin(1, "conversation maple", 2_000_004);
  assert.equal(team().queue.isEarlyClosed(1), false);
  assert.equal(rows("select count(*) from mark where delivery = 2")[0]?.[0], 1);
});

test("a message that stays in the line of an idle agent is in doubt after 20 seconds, and not while it works", async (context) => {
  const { fromUser, send, read, endFirst, states } = await world(context);
  fromUser("second");
  await send();
  await endFirst(finished, at("waitsInAgent"));
  assert.equal(await read(at("waitsInAgent", working), 100_000), null);
  assert.equal(await read(at("waitsInAgent", idleSince(100_000)), 119_999), null);
  await read(at("waitsInAgent", idleSince(100_000)), 120_000);
  assert.equal(states()[1]?.[0], "unconfirmed");
});

test("a terminal that ended without any line leaves the message in doubt at once", async (context) => {
  const { fromUser, send, change, states, tries } = await world(context);
  fromUser("second");
  await send();
  await change(1, { kind: "terminalEnded", mark: "one", turn: finished }, 20, at("notKnown", ended));
  assert.deepEqual([states(), tries()[0]?.[2]], [[["finished", null], ["unconfirmed", "the terminal ended"]], "not known"]);
});

each("a message in the line of an agent that changed to another conversation is in doubt when the terminal ends", async (context, restarts) => {
  for (const [place, state] of [["waitsInAgent", "unconfirmed"], ["enteredTurn", "interrupted"]] as const) {
    const { fromUser, send, change, states, path } = await world(context, restarts);
    fromUser("second");
    await send();
    writeIn(path, "update session set conversation = 'another' where id = 1");
    await change(1, { kind: "terminalEnded", mark: "one", turn: { kind: "open" } }, 20, at(place, ended));
    assert.deepEqual(states()[1], [state, "the terminal ended"]);
  }
});

test("a crash offers to go on only with the turn, and the message that entered it leaves the Inbox with it", async (context) => {
  const { fromUser, send, read, change, team, path } = await world(context);
  fromUser("second");
  await send();
  await read(at("enteredTurn"), 12);
  team().sessions.end(1, 15, null);
  await change(1, { kind: "terminalEnded", mark: "one", turn: { kind: "open" } }, 20, at("enteredTurn", ended));
  writeIn(path, "insert into crash (seen_ms, last_ms) values (15, 15); update session set crash = 1 where id = 1");
  assert.deepEqual(team().crashes.open().flatMap(({ turns }) => turns.map(({ delivery }) => delivery)), [1]);
  const inInbox = () => team().inbox.troubles(21).ended.map(({ delivery }) => delivery).toSorted();
  assert.deepEqual(inInbox(), [1, 2]);
  team().crashes.goOn(1, [1], () => "go on", 0, new Map(), 21);
  assert.deepEqual(inInbox(), []);
});

test("a message that entered a turn ends the works that it goes on with", async (context) => {
  const { fromUser, send, endFirst, path, rows } = await world(context);
  fromUser("second");
  writeIn(path, "insert into left_work (message, position, key, kind, started_ms, goes_on) values (1, 0, 'work', 'command', 1, 2)");
  await send();
  await endFirst(finished, at("enteredTurn"));
  assert.deepEqual(rows("select done_ms from left_work"), [[20]]);
});

test("a room sees the bot in another turn while a try is open", async (context) => {
  const { fromUser, send, endFirst, path, team } = await world(context);
  fromUser("second");
  await send();
  await endFirst(finished, at("waitsInAgent"));
  fromUser("third");
  writeIn(path, "pragma foreign_keys = off; insert into room (project, name, created_ms) values (1, 'plans', 1); update delivery set room = 1 where id = 3");
  assert.deepEqual(team().queue.line(1, 21).rooms.flatMap(({ called }) => called.map(({ isInAnotherTurn }) => isInAnotherTurn)), [true]);
});

test("a message that passes ahead of the others waits for the open try too", async (context) => {
  const { fromUser, send, endFirst, claim, path } = await world(context);
  fromUser("second");
  await send();
  await endFirst(finished, at("waitsInAgent"));
  fromUser("third");
  writeIn(path, "update delivery set continues = 1 where id = 3");
  assert.equal(await claim("three", 21), null);
});

test("a removed bot says that the agent received the message also when its turn ends after it", async (context) => {
  const { fromUser, send, read, team } = await world(context);
  fromUser("second");
  await send();
  await read(at("enteredTurn"), 12);
  const [early] = team().queue.line(1, 13).waiting;
  assert.ok(early);
  const removed = afterEvent(early, { kind: "botRemoved" }, 20)?.delivery;
  assert.deepEqual([removed?.state, removed?.reason?.kind], ["interrupted", "receivedInTurn"]);
});

each("the next try of the turn goes while the message that entered waits, and both end together", async (context, restarts) => {
  const { fromUser, send, endFirst, claim, change, states, tries } = await world(context, restarts);
  fromUser("second");
  fromUser("third");
  await send();
  await endFirst(forNow, at("enteredTurn"));
  assert.deepEqual([states()[0]?.[0], tries()[0]?.slice(1)], ["arrived", [20, null, null]]);
  const again = await claim("again", 10_000_000);
  assert.deepEqual([again?.delivery.id, again?.delivery.marks.at(-1)?.kind], [1, "goOn"]);
  await change(1, { kind: "markFound", mark: "again" }, 10_000_001);
  await change(1, { kind: "turnRead", mark: "again", turn: finished }, 10_000_002);
  assert.deepEqual([states().map(([state]) => state), tries()[0]?.[2]], [["finished", "finished", "waiting"], "entered"]);
  assert.equal((await claim("three", 10_000_003))?.delivery.id, 3);
});

each("a next try in another conversation puts the message that entered right behind it", async (context, restarts) => {
  const { fromUser, send, endFirst, claim, change, states, tries, path, rows } = await world(context, restarts);
  fromUser("second");
  fromUser("third");
  await send();
  await endFirst(forNow, at("enteredTurn"));
  writeIn(path, "update session set conversation = 'another' where id = 1");
  assert.equal((await claim("again", 10_000_000))?.delivery.id, 1);
  assert.deepEqual([states()[1], tries()[0]?.[2], rows("select refused_ms from mark where text = 'two'")], [["waiting", null], "other conversation", [[10_000_000]]]);
  await change(1, { kind: "markFound", mark: "again" }, 10_000_001);
  await change(1, { kind: "turnRead", mark: "again", turn: finished }, 10_000_002);
  assert.equal((await claim("three", 10_000_003))?.delivery.id, 2);
});

each("when the user gives up the turn, the message that entered says that the agent had it", async (context, restarts) => {
  const { fromUser, send, endFirst, change, states, team } = await world(context, restarts);
  fromUser("second");
  await send();
  await endFirst(forNow, at("enteredTurn"));
  await change(1, { kind: "gaveUp" }, 30);
  assert.deepEqual(states(), [["failed", "the user gave up"], ["interrupted", "the agent received it in the turn of another message, which ended without an answer"]]);
  assert.deepEqual(team().inbox.troubles(31).ended, []);
});

each("a bot that is turned off or removed leaves no try open, and never says that the message wasn't sent", async (context, restarts) => {
  const received = "the agent received it in the turn of another message, which ended without an answer";
  for (const [place, expected] of [["enteredTurn", ["interrupted", received]], ["notKnown", ["cancelled", "bot removed, the message may have arrived"]]] as const) {
    const { fromUser, send, read, states, tries, team } = await world(context, restarts);
    fromUser("second");
    await send();
    await read(at(place), 12);
    assert.equal(team().store.removeBot(1, 20), "removed");
    assert.deepEqual([states(), tries()[0]?.[2]], [[["interrupted", "bot removed"], expected], place === "enteredTurn" ? "entered" : "bot removed"]);
  }
  for (const [place, state] of [["enteredTurn", "interrupted"], ["waitsInAgent", "waiting"], ["notKnown", "unconfirmed"], ["beganTurn", "arrived"]] as const) {
    const { fromUser, send, change, states, tries, team } = await world(context, restarts);
    fromUser("second");
    await send();
    team().sessions.end(1, 15, null);
    await change(1, { kind: "terminalEnded", mark: "one", turn: { kind: "open" } }, 20, at(place, ended));
    assert.deepEqual([states()[1]?.[0], tries()[0]?.[3]], [state, 20], place);
  }
});

test("nothing takes the message from the queue while its try is open", async (context) => {
  const { fromUser, send, change, team, states, endFirst, claim } = await world(context);
  fromUser("second");
  await send();
  const events: readonly DeliveryEvent[] = [{ kind: "cancelled", by: "user" }, { kind: "triedNow" }, { kind: "claimed", session: 1, mark: "x" }, { kind: "roomClosed", because: "leftRoom" }];
  for (const event of events) assert.equal(await change(2, event, 11), null, event.kind);
  await endFirst(finished, at("waitsInAgent"));
  fromUser("third");
  assert.deepEqual([await claim("three", 21), states().map(([state]) => state)], [null, ["finished", "waiting", "waiting"]]);
  assert.equal(team().queue.line(1, 21).waiting[0]?.early?.mark, "two");
});

test("one message at a time enters, in the order of the user, before the ones of bots", async (context) => {
  const { fromUser, fromBot, send, endFirst, team } = await world(context);
  assert.equal(await send(), null, "nothing waits");
  fromBot();
  assert.equal(await send(), null, "only the user");
  fromUser("second");
  fromUser("third");
  assert.equal((await send())?.delivery.id, 3);
  assert.equal(await send("three", 11), null, "one at a time");
  await endFirst(finished, at("enteredTurn"));
  assert.equal(await send("three", 21), null, "no turn is open");
  assert.equal(team().queue.line(1, 21).waiting.find(({ early }) => early), undefined);
});

test("no message enters with the team paused, a held session, a turn that waits for its next try, another agent, or an image", async (context) => {
  const line = async (sql: string) => {
    const { fromUser, send, path, tries } = await world(context);
    fromUser("second");
    writeIn(path, sql);
    assert.deepEqual([await send(), tries()], [null, []], sql);
  };
  await line("update team set paused_ms = 1, paused_because = 'user'");
  await line("update session set held = 'stopped' where id = 1");
  await line("update delivery set next_ms = 9 where id = 1");
  await line("update delivery set next_ms = 11 where id = 2");
  await line("update bot set is_on = 0 where id = 1");
  await line("update bot set agent = 'codex' where id = 1");
  await line("pragma foreign_keys = off; insert into message_image (message, position, image) values (2, 1, 'a')");
});

test("a turn that failed with a message inside ends both as failed, and counts once in the failures in a row", async (context) => {
  const { fromUser, send, change, team, states } = await world(context);
  fromUser("second");
  await send();
  await change(1, { kind: "terminalEnded", mark: "one", turn: forNow }, 20, at("enteredTurn", ended));
  assert.deepEqual(states(), [["failed", "the terminal ended"], ["failed", "the terminal ended"]]);
  assert.deepEqual(team().queue.line(1, 21).lastTurns.map(({ hasFailed }) => hasFailed), [true]);
});

test("a restored copy never sends a message with an open try, and keeps it in doubt", async (context) => {
  for (const hasEnded of [true, false]) {
    const { fromUser, send, endFirst, team, folder } = await world(context);
    fromUser("second");
    fromUser("third");
    await send();
    if (hasEnded) await endFirst(finished, at("waitsInAgent"));
    assert.equal((await team().store.copyDaily("2026-12-26")).kind, "made");
    const copy = join(temporaryFolder(context), "copy");
    mkdirSync(copy, { mode: 0o700 });
    copyFileSync(join(folder, "copies", "team-2026-12-26.db"), join(copy, "team.db"));
    const restored = await openTeam({ rules: deliveryRules, folder: copy, now: () => 100 });
    context.after(() => restored.close());
    const path = join(copy, "team.db");
    assert.deepEqual(rowsIn(path, "select state, reason from delivery where id = 2"), [hasEnded ? ["unconfirmed", "restored from a copy"] : ["cancelled", "restored from a copy, may have been sent"]]);
    assert.deepEqual(rowsIn(path, "select outcome, ended_ms from early_try"), [["restored", 100]]);
    assert.deepEqual(rowsIn(path, "select delivery, outcome from restored_delivery order by delivery"), [[2, "in doubt"], [3, "cancelled"]]);
  }
});

test("a database of the version before opens with the same queue", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const migrations = readMigrations();
  const older = migrations.slice(0, migrations.findIndex(({ sql }) => sql.includes("create table early_try")));
  const old = await openTeam({ rules: deliveryRules, folder, now: () => 1, migrations: older });
  await old.close();
  const path = join(folder, "team.db");
  writeIn(path, `insert into project (name, card_prefix) values ('one', 'ONE');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'maple', 'claude', '/a', 1);
    insert into session (bot, opened_ms) values (1, 1);
    insert into message (project, author, text, created_ms) values (1, 'user', 'first', 1), (1, 'user', 'second', 2);
    insert into delivery (message, project, bot) values (1, 1, 1), (2, 1, 1);
    insert into mark (text, delivery, kind, sending_ms) values ('one', 1, 'message', 1);
    update delivery set session = 1, mark = 'one', sending_ms = 1, state = 'sending' where id = 1;`);
  const saved = () => [rowsIn(path, "select * from delivery order by id"), rowsIn(path, "select * from mark")];
  const rows = saved();
  const team = await openTeam({ rules: deliveryRules, folder, now: () => 1 });
  context.after(() => team.close());
  assert.deepEqual([saved(), team.queue.line(1, 1).waiting.map(({ id }: Delivery) => id), team.queue.isEarlyClosed(1)], [rows, [2], false]);
});
