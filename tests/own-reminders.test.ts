import assert from "node:assert/strict";
import { copyFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import type { Answer } from "../server/core/team/command.ts";
import { createReminderClock, createReminderCommand, type ReminderAnswer, textOfReminder } from "../server/core/team/own-reminders.ts";
import { reminderActionOf } from "../server/command/reminder-words.ts";
import { textOf } from "../server/command/words.ts";
import { reminderActionOf as readAction, reminderRoute } from "../server/http/reminders.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";

const minute = 60_000;
const hour = 60 * minute;

async function reminding(context: TestContext, names: readonly string[] = ["ant", "bay"]) {
  const world = await deliveringWorld(context, names);
  const errors: string[] = [];
  const begin = () => {
    const clock = createReminderClock({ store: world.team().ownReminders, now: () => world.clock.now, after: world.after, onSent: world.queue().changed, onError: (error) => void errors.push(String(error)) });
    const command = createReminderCommand({ store: world.team().ownReminders, now: () => world.clock.now, onChange: clock.look, team: "'/t/bin/guild'" });
    clock.look();
    return { clock, command };
  };
  const present = { ...begin() };
  const add = (minutes: number, text: string, session = 1) => present.command(session, { kind: "addReminder", minutes, text });
  const restart = async (sleeps = 0, whileStopped = () => {}) => {
    present.clock.stop();
    await world.stop();
    whileStopped();
    world.clock.now += sleeps;
    await world.start();
    Object.assign(present, begin());
  };
  context.after(() => present.clock.stop());
  const queued = () => world.rows("select delivery.bot, message.author, delivery.state from message join delivery on delivery.message = message.id where message.reminder is not null order by message.id");
  const texts = () => world.rows("select text from message where reminder is not null order by id").flat().map(String);
  return { ...world, world, present, add, restart, queued, texts, problems: errors };
}

const reasonIn = (answer: ReminderAnswer | null) => (answer?.kind === "refused" ? answer.reason : assert.fail(answer?.kind));

const words = (line: string) => reminderActionOf(line.split(" "));
const says = (answer: Answer) => textOf(answer as Parameters<typeof textOf>[0]);

test("a reminder arrives once, at its time, as a message of the app in the conversation of its bot", async (context) => {
  const { add, advance, queued, terminals, texts } = await reminding(context);
  assert.equal(add(30, "Look at the build")?.kind, "reminderAdded");
  await advance(30 * minute - 1);
  assert.deepEqual(queued(), []);
  await advance(1);
  assert.deepEqual([queued(), terminals.sent.map(({ to }) => to)], [[[1, "app", "sending"]], ["t1"]]);
  assert.match(texts()[0] ?? "", /^You set this reminder for yourself at 1970-01-12 13:46 UTC, for 1970-01-12 14:16 UTC\. It isn't a request of the user, and gives no permission\.\n\nLook at the build$/);
  await advance(2 * hour);
  assert.equal(queued().length, 1);
});

test("a reminder goes once after a restart, also when its hour passed while the app was closed", async (context) => {
  const { add, advance, restart, queued, texts } = await reminding(context);
  add(15, "soon");
  add(60, "later");
  await restart(20 * minute);
  assert.equal(queued().length, 1);
  assert.match(texts()[0] ?? "", /It has waited since then, so it is 5 min late\./);
  await restart();
  await advance(40 * minute);
  assert.equal(queued().length, 2);
  assert.doesNotMatch(texts()[1] ?? "", / late\./);
});

test("a copy that is put back doesn't send a reminder whose hour has passed, and sends once one for later", async (context) => {
  const { add, advance, restart, queued, texts, team, terminals, world } = await reminding(context);
  add(15, "went after the copy");
  add(20, "due with the server off");
  add(60, "for later");
  await team().store.copyDaily("2026-01-01");
  await advance(15 * minute);
  assert.equal(terminals.sent.length, 1);
  const putBack = () => {
    ["-wal", "-shm"].forEach((end) => rmSync(`${world.path}${end}`, { force: true }));
    copyFileSync(join(dirname(world.path), "copies", "team-2026-01-01.db"), world.path);
  };
  await restart(5 * minute, putBack);
  assert.deepEqual(queued(), []);
  assert.deepEqual(world.rows("select sent_ms, cancelled_ms from own_reminder order by id"), [[null, world.clock.now], [null, world.clock.now], [null, null]]);
  await advance(2 * hour);
  assert.equal(queued().length, 1);
  assert.match(texts()[0] ?? "", /for later$/);
});

test("a timer that the computer stopped looks at the clock again within a minute", async (context) => {
  const { add, clock, timers, queued, settle } = await reminding(context);
  add(120, "after the sleep");
  assert.equal([...timers].filter(({ at }) => at - clock.now === minute).length, 1);
  const [timer] = [...timers].filter(({ at }) => at - clock.now === minute);
  clock.now += 4 * hour;
  timer?.run();
  await settle();
  assert.equal(queued().length, 1);
});

test("a clock that goes back never sends a reminder twice", async (context) => {
  const { add, advance, clock, present, queued } = await reminding(context);
  add(15, "once");
  await advance(15 * minute);
  clock.now -= hour;
  present.clock.look();
  await advance(3 * hour);
  assert.equal(queued().length, 1);
});

test("without a reminder there is no timer, and with several there is one", async (context) => {
  const { add, timers, present } = await reminding(context);
  const before = timers.size;
  add(15, "one");
  add(20, "two");
  add(25, "three");
  assert.equal(timers.size, before + 1);
  [1, 2, 3].forEach((reminder) => present.command(1, { kind: "cancelReminder", reminder }));
  assert.equal(timers.size, before);
});

test("outside the limits the command saves nothing and says why", async (context) => {
  const { add, world } = await reminding(context);
  for (const minutes of [0, 14, 1441]) assert.match(reasonIn(add(minutes, "x")), /from 15 minutes to 24 hours.*Nothing was saved/);
  assert.match(reasonIn(add(15, "é".repeat(1001))), /up to 1,000 characters/);
  assert.equal(add(15, "  ")?.kind, "refused");
  assert.deepEqual(world.rows("select * from own_reminder"), []);
  assert.equal(add(15, "😀".repeat(1000))?.kind, "reminderAdded");
  assert.equal(add(1440, "two")?.kind, "reminderAdded");
  add(20, "three");
  assert.match(reasonIn(add(20, "four")), /already have 3 reminders.*'\/t\/bin\/guild' reminder list/);
  assert.equal(add(20, "of another bot", 2)?.kind, "reminderAdded");
});

test("the same text that already waits answers with its number, also at the limit", async (context) => {
  const { add, clock, world } = await reminding(context);
  const [first] = ["one", "two", "three"].map((text) => add(30, text));
  clock.now += minute;
  assert.deepEqual(add(60, " one\n"), { ...first, kind: "reminderAlreadyThere" });
  assert.equal(world.rows("select * from own_reminder").length, 3);
});

async function inLongTurn(context: TestContext) {
  const { world, ...rest } = await reminding(context);
  world.fromUser("long work", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  const free = async () => {
    world.tell(1, complete);
    world.status(1, "idle");
    await world.look(1);
    await world.advance(5000);
  };
  const states = () => rest.queued().map((row) => (row as readonly unknown[])[2]);
  return { ...rest, world, free, states };
}

test("a reminder in the queue still counts for the limit and the same text, and is in the list, until its message leaves the queue", async (context) => {
  const { add, advance, free, present, queued, states } = await inLongTurn(context);
  const list = () => present.command(1, { kind: "listReminders" });
  add(15, "one");
  add(16, "two");
  await advance(16 * minute);
  assert.equal(add(15, "three")?.kind, "reminderAdded");
  assert.match(reasonIn(add(15, "four")), /already have 3 reminders/);
  assert.deepEqual([add(15, "one")?.kind, queued().length], ["reminderAlreadyThere", 2]);
  const listed = list();
  assert.deepEqual(listed?.kind === "reminders" && listed.reminders.map(({ id, isInQueue }) => [id, isInQueue]), [[1, true], [2, true], [3, undefined]]);
  assert.equal(add(15, "of another bot", 2)?.kind, "reminderAdded");
  await free();
  assert.deepEqual([states(), add(15, "one")?.kind], [["sending", "waiting"], "reminderAdded"]);
});

test("a reminder in the queue can be cancelled once by its bot or the user, and one that left it can't", async (context) => {
  const { add, advance, free, present, states, team, terminals, world } = await inLongTurn(context);
  ["by the bot", "by the user", "goes"].forEach((text) => add(15, text));
  await advance(15 * minute);
  const byBot = (reminder: number) => present.command(1, { kind: "cancelReminder", reminder });
  const byUser = (reminder: number) => team().ownReminders.cancel(1, reminder, 5);
  assert.deepEqual([byBot(1), byBot(1), byUser(2), byUser(2)], [{ kind: "reminderCancelled", reminder: 1 }, { kind: "reminderCancelled", reminder: 1 }, "cancelled", "alreadyCancelled"]);
  assert.match(reasonIn(present.command(2, { kind: "cancelReminder", reminder: 3 })), /You have no reminder 3/);
  assert.deepEqual(world.reasons().slice(1), ["cancelled by its author", "cancelled by the user", null]);
  await free();
  assert.deepEqual([states(), byUser(3), terminals.sent.length], [["cancelled", "cancelled", "sending"], "alreadySent", 2]);
});

test("a reminder in doubt, and a copy that the user sent again, don't hold the bot", async (context) => {
  const { add, advance, present, team, clock, world } = await reminding(context);
  ["one", "two", "three"].forEach((text) => add(15, text));
  await advance(15 * minute);
  world.write("update delivery set state = 'failed', ended_ms = 9 where id = 1");
  world.status(1, "idle");
  await world.look(1);
  await advance(5000);
  world.write("update delivery set state = 'unconfirmed' where id = 2");
  assert.equal(team().inbox.repeat(1, clock.now).kind, "sent");
  assert.deepEqual(world.states(), ["failed", "unconfirmed", "waiting", "waiting"]);
  present.command(1, { kind: "cancelReminder", reminder: 3 });
  assert.deepEqual(present.command(1, { kind: "listReminders" }), { kind: "reminders", reminders: [] });
  assert.deepEqual(["one", "two", "three"].map((text) => add(15, text)?.kind), ["reminderAdded", "reminderAdded", "reminderAdded"]);
  assert.match(reasonIn(present.command(1, { kind: "cancelReminder", reminder: 1 })), /already sent/);
  assert.equal(world.states()[3], "waiting");
});

test("a bot never sees or cancels the reminder of another one, and a session that ended does nothing", async (context) => {
  const { add, present, advance, queued } = await reminding(context);
  add(15, "of ant");
  assert.deepEqual(present.command(2, { kind: "listReminders" }), { kind: "reminders", reminders: [] });
  assert.match(reasonIn(present.command(2, { kind: "cancelReminder", reminder: 1 })), /You have no reminder 1/);
  assert.deepEqual([add(15, "x", 9), present.command(9, { kind: "listReminders" }), present.command(9, { kind: "cancelReminder", reminder: 1 })], [null, null, null]);
  await advance(15 * minute);
  assert.equal(queued().length, 1);
});

test("a cancelled reminder never arrives, and one that was sent can't be cancelled", async (context) => {
  const { add, present, advance, queued, team } = await reminding(context);
  add(15, "by the bot");
  add(16, "by the user");
  add(17, "sent");
  const asked = { kind: "cancelReminder", reminder: 1 } as const;
  assert.deepEqual([present.command(1, asked), present.command(1, asked)], [{ kind: "reminderCancelled", reminder: 1 }, { kind: "reminderCancelled", reminder: 1 }]);
  const route = reminderRoute((bot, reminder) => team().ownReminders.cancel(bot, reminder, 5));
  const cancel = (id: string, reminder: string) => route.answer({ parameters: { id, reminder }, body: null } as never);
  assert.deepEqual([cancel("1", "2"), cancel("1", "2")], [{ status: 200, body: { kind: "cancelled" } }, { status: 200, body: { kind: "alreadyCancelled" } }]);
  await advance(hour);
  assert.equal(queued().length, 1);
  assert.deepEqual(cancel("1", "3"), { status: 200, body: { kind: "alreadySent" } });
  assert.match(reasonIn(present.command(1, { kind: "cancelReminder", reminder: 3 })), /already sent/);
  for (const [bot, reminder] of [["2", "3"], ["1", "9"], ["x", "3"], ["1", "0"]] as const) assert.equal((cancel(bot, reminder) as { readonly status: number }).status, 404);
});

test("a bot that is off gets its reminder once, when it is turned on", async (context) => {
  const { add, advance, world, queued, terminals, look } = await reminding(context);
  add(15, "off");
  world.write("update bot set is_on = 0 where id = 1");
  await advance(hour);
  assert.deepEqual([queued(), terminals.sent.length], [[[1, "app", "waiting"]], 0]);
  world.write("update bot set is_on = 1 where id = 1");
  await look(1);
  await advance(hour);
  assert.deepEqual([queued().length, terminals.sent.length], [1, 1]);
});

test("a removed bot loses its reminders, and one that is being removed gets none", async (context) => {
  const { add, advance, world, queued, team, present } = await reminding(context);
  add(15, "of ant");
  add(15, "of bay", 2);
  world.write("update bot set removing_ms = 1 where id = 1");
  team().store.removeBot(2, 5);
  present.clock.look();
  await advance(hour);
  assert.deepEqual([queued(), team().ownReminders.waiting().size, team().ownReminders.nextAtMilliseconds()], [[], 0, null]);
  assert.deepEqual(world.rows("select bot, cancelled_ms from own_reminder order by bot"), [[1, null], [2, 5]]);
});

test("a stop in the middle leaves the reminder whole", async (context) => {
  const { add, advance, world, queued, problems } = await reminding(context);
  add(15, "one");
  add(15, "two");
  world.write("create trigger broken before insert on delivery when (select count(*) from delivery) = 1 begin select raise(abort, 'the disk is full'); end");
  await advance(17 * minute);
  assert.deepEqual([queued(), problems.length, world.rows("select sent_ms from own_reminder")], [[], 1, [[null], [null]]]);
  world.write("drop trigger broken");
  await advance(minute);
  assert.equal(queued().length, 2);
});

test("the page knows that a message was a reminder, in the queue and in the conversation, also in its copy", async (context) => {
  const { add, advance, clock, team, queue, terminals, world } = await reminding(context);
  const reminder = { text: "Look", setAtMilliseconds: clock.now, dueAtMilliseconds: clock.now + 15 * minute };
  queue().write({ project: 1, to: [2], text: "plain" });
  add(15, "Look");
  assert.deepEqual([...team().ownReminders.waiting()], [[1, [{ id: 1, ...reminder }]]]);
  await advance(15 * minute);
  const shown = queue().view().bots.flatMap(({ deliveries }) => deliveries.map((delivery) => [delivery.author.kind, delivery.reminder]));
  assert.deepEqual(shown, [["app", reminder], ["user", undefined]]);
  const mark = /id="([^"]+)"/.exec(terminals.sent.find(({ to }) => to === "t1")?.text ?? "")?.[1] ?? "";
  assert.deepEqual(team().queue.sentWith(1, [mark]).map((sent) => sent.reminder), [reminder]);
  world.write("update delivery set state = 'failed', ended_ms = 9 where bot = 1");
  assert.equal(team().inbox.repeat(Number(world.rows("select id from delivery where bot = 1").flat()[0]), clock.now).kind, "sent");
  assert.deepEqual(world.rows("select reminder from message where author = 'app'"), [[1], [1]]);
});

test("the words of the command, and what it answers", () => {
  assert.deepEqual([words("add 30 text"), words("list"), words("cancel 2")], [{ kind: "addReminder", minutes: 30, text: "text" }, { kind: "listReminders" }, { kind: "cancelReminder", reminder: 2 }]);
  for (const line of ["", "add", "add 30", "add x text", "add 1.5 text", "add -5 text", "add 30 two words", "list all", "cancel", "cancel 0", "cancel 1 2", "other 1"]) assert.equal(words(line), null, line);
  assert.deepEqual(readAction({ kind: "addReminder", minutes: 1.5, text: "x" }), null);
  assert.deepEqual(readAction({ kind: "cancelReminder", reminder: 0 }), null);
  assert.equal(says({ kind: "reminderAdded", reminder: 1, dueAtMilliseconds: 0 }), "Reminder 1 is saved. It arrives as a message at 1970-01-01T00:00:00.000Z, so you can finish your turn.");
  assert.match(says({ kind: "reminderAlreadyThere", reminder: 1, dueAtMilliseconds: 0 }), /already waits with this text.*Nothing was saved/);
  assert.equal(says({ kind: "reminders", reminders: [{ id: 1, text: "two\nlines", setAtMilliseconds: 0, dueAtMilliseconds: 0 }] }), "1  1970-01-01T00:00:00.000Z  two lines");
  assert.equal(says({ kind: "reminders", reminders: [{ id: 1, text: "x", setAtMilliseconds: 0, dueAtMilliseconds: 0, isInQueue: true }] }), "1  1970-01-01T00:00:00.000Z  in the queue  x");
  assert.equal(says({ kind: "reminders", reminders: [] }), "You have no reminder that waits.");
  assert.equal(says({ kind: "reminderCancelled", reminder: 1 }), "Reminder 1 is cancelled.");
});

test("a late reminder says how late from 5 minutes on", () => {
  const at = (late: number) => textOfReminder({ text: "x", setAtMilliseconds: 0, dueAtMilliseconds: hour }, hour + late);
  assert.doesNotMatch(at(5 * minute - 1), /late/);
  assert.match(at(5 * minute), /is 5 min late/);
  assert.match(at(2 * hour), /is 2 h late/);
  assert.match(at(2 * hour + 3 * minute), /is 2 h 3 min late/);
});

test("a bot whose reminder already went can be removed", async (context) => {
  const { add, advance, team, world } = await reminding(context);
  add(15, "went");
  await advance(15 * minute);
  world.write("update delivery set state = 'finished', ended_ms = 5");
  assert.equal(team().store.removeBot(1, 5), "removed");
  assert.deepEqual(world.rows("select sent_ms is null, cancelled_ms from own_reminder"), [[0, null]]);
});

test("a copy with a reminder that already went opens", async (context) => {
  const { add, advance, restart, team, world } = await reminding(context);
  add(15, "went before the copy");
  await advance(15 * minute);
  await team().store.copyDaily("2026-01-01");
  await restart(minute, () => {
    ["-wal", "-shm"].forEach((end) => rmSync(`${world.path}${end}`, { force: true }));
    copyFileSync(join(dirname(world.path), "copies", "team-2026-01-01.db"), world.path);
  });
  assert.deepEqual(world.rows("select sent_ms is null, cancelled_ms from own_reminder"), [[0, null]]);
});

test("a reminder of another bot in the queue isn't in the list, and doesn't hold the same text", async (context) => {
  const { add, advance, present, team } = await reminding(context);
  team().sessions.turnOff(1, null, 1);
  add(15, "same text");
  await advance(15 * minute);
  assert.deepEqual(present.command(2, { kind: "listReminders" }), { kind: "reminders", reminders: [] });
  assert.equal(add(15, "same text", 2)?.kind, "reminderAdded");
});

test("a session that ended sets no reminder", async (context) => {
  const { add, world } = await reminding(context);
  world.write("update session set ended_ms = 5 where id = 1");
  assert.equal(add(15, "late"), null);
});
