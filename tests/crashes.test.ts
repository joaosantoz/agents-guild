import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createCrashes, goOnAfterCrashText } from "../server/core/team/crashes.ts";
import { createInboxLines } from "../server/core/team/inbox-lines.ts";
import { failuresToTell } from "../server/core/team/run-counts.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { spaceMilliseconds } from "../server/core/team/usage-limits.ts";
import { DatabaseSync } from "node:sqlite";
import { endedRunsOf } from "../server/adapters/sqlite/runs.ts";
import { createUserApprovals } from "../server/adapters/sqlite/user-approvals.ts";
import { inboxRoutes } from "../server/http/inbox.ts";
import { reply, started } from "./card-world.ts";
import { complete, deliveringWorld, interrupted, limited } from "./delivering-world.ts";
import { world as sessionWorld } from "./team-world.ts";

type Base = Pick<Awaited<ReturnType<typeof deliveringWorld>>, "team" | "clock" | "terminals" | "terminalOf" | "openBot" | "look" | "rows" | "advance" | "status">;
const names = ["maple", "biscuit", "pebble", "cedar", "daisy", "ember", "flint", "grove"];
const all = names.map((_name, index) => index + 1);
const goOnStart = "Your turn on one message was cut";

function crashing(world: Base, identityOf: (folder: string) => string | null = () => null) {
  // Each page shows its own list, and its click sends what it showed.
  const page = () => {
    const crashes = createCrashes({ store: world.team().crashes, runs: createRuns(world.team().board, () => world.clock.now, identityOf, "/t/bin/guild"), boardRevision: () => world.team().boardPage.revision(), onChange: () => undefined, now: () => world.clock.now });
    const shown = crashes.open();
    return { ...crashes, shown, click: () => shown.flatMap(({ id, turns }) => crashes.goOn(id, turns.map(({ delivery }) => delivery))) };
  };
  const lose = (bot: number, isLost = true) => {
    const session = Number(world.rows(`select id from session where bot = ${bot} and ended_ms is null`).flat()[0]);
    world.terminals.finish(world.terminalOf(bot), { reason: "serverDied", exitCode: null });
    world.team().sessions.end(session, world.clock.now, null, isLost);
  };
  return {
    page, lose,
    crash: async (...bots: readonly number[]) => {
      bots.forEach((bot) => lose(bot));
      world.clock.now += 1000;
      bots.forEach(world.openBot);
      await world.look(...bots);
    },
    open: () => world.team().crashes.open(),
    cut: () => world.team().crashes.open().flatMap(({ turns }) => turns.map(({ bot }) => bot)),
    waiting: (bot: number) => world.rows(`select message.text from delivery join message on message.id = delivery.message where delivery.bot = ${bot} and delivery.state = 'waiting' order by delivery.id`).flat(),
    sentTo: (bot: number) => world.terminals.sent.filter(({ to }) => to === world.terminalOf(bot)).map(({ text }) => text),
  };
}

function endedRunsIn(path: string) {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return endedRunsOf(database, 1);
  } finally {
    database.close();
  }
}

function userApprovalsIn(path: string) {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const approvals = createUserApprovals(database);
    const goOn = Number(database.prepare("select message from delivery where continues is not null").get()?.["message"]);
    return { listed: approvals.messagesOfUser(1, null, 10).map(({ text }) => text), goOn: approvals.messageFor(1, 1, goOn) };
  } finally {
    database.close();
  }
}

async function working(context: TestContext, bots: readonly number[] = all) {
  const base = await deliveringWorld(context, names);
  for (const bot of bots) base.fromUser(`work of ${names[bot - 1]}`, bot);
  await base.look(...bots);
  bots.forEach(base.receives);
  await base.look(...bots);
  return { ...base, ...crashing(base) };
}

test("one click continues each of 8 bots once, one every 20 s, also with two clicks and two pages", async (context) => {
  const cut = await working(context);
  const writtenAt = Number(cut.rows("select created_ms from message where id = 1").flat()[0]);
  await cut.crash(...all);
  assert.deepEqual([cut.open().length, cut.cut()], [1, all]);
  const pages = [cut.page(), cut.page()];
  assert.deepEqual([pages[0]?.click(), pages[0]?.click(), pages[1]?.click()], [all, [], []]);
  assert.deepEqual([cut.open(), all.map((bot) => cut.waiting(bot))], [[], all.map((bot) => [goOnAfterCrashText({ author: "user", bot: null, text: `work of ${names[bot - 1]}`, writtenAtMilliseconds: writtenAt })])]);
  await cut.look(...all);
  assert.deepEqual(all.map((bot) => cut.sentTo(bot).length), [1, 0, 0, 0, 0, 0, 0, 0]);
  await cut.advance(spaceMilliseconds - 1);
  assert.equal(all.filter((bot) => cut.sentTo(bot).length).length, 1);
  await cut.advance(1);
  assert.equal(all.filter((bot) => cut.sentTo(bot).length).length, 2);
  await cut.advance(spaceMilliseconds * 7);
  all.forEach((bot) => assert.deepEqual([cut.sentTo(bot).length, cut.sentTo(bot)[0]?.includes(goOnStart)], [1, true]));
  assert.deepEqual(cut.team().inbox.troubles(cut.clock.now).ended, []);
});

const hour = 60 * 60_000;
const grace = 3 * 60_000;

// Bot 3 reached the limit of the account, and the turns of bots 1 and 2 were cut by a crash.
async function cutAtLimit(context: TestContext) {
  const cut = await working(context, [1, 2, 3]);
  const until = cut.clock.now + hour;
  cut.tell(3, limited(until));
  cut.status(3, "error");
  await cut.look(3);
  await cut.advance(5000);
  await cut.crash(1, 2);
  const goOns = () => [1, 2].map((bot) => cut.sentTo(bot).filter((text) => text.includes(goOnStart)).length);
  return { ...cut, until, goOns, advanceTo: (time: number) => cut.advance(time - cut.clock.now) };
}

test("at a limit of the account, the text to go on waits for the hour and three minutes, and then the bots go on 20 s apart, also after a restart", async (context) => {
  for (const restarts of [false, true]) {
    const cut = await cutAtLimit(context);
    assert.deepEqual(cut.page().click(), [1, 2]);
    await cut.look(1, 2);
    if (restarts) {
      await cut.stop();
      await cut.start();
      await cut.lookAtAll();
    }
    await cut.advanceTo(cut.until + grace - 1000);
    assert.deepEqual(cut.goOns(), [0, 0]);
    const shown = cut.queue().view().bots.find(({ bot }) => bot === 1)?.deliveries[0];
    assert.deepEqual([shown?.waitsBecause?.kind, shown?.reason], ["limit", null]);
    await cut.advance(spaceMilliseconds * 5);
    assert.deepEqual(cut.goOns(), [1, 1]);
    const times = cut.rows("select mark.sending_ms from mark join delivery on delivery.id = mark.delivery where delivery.continues is not null order by mark.sending_ms").flat().map(Number);
    assert.equal(times.length, 2);
    assert.ok((times[0] ?? 0) >= cut.until + grace && (times[1] ?? 0) - (times[0] ?? 0) >= spaceMilliseconds, JSON.stringify(times));
    assert.deepEqual(cut.errors, []);
  }
});

test("at a limit, a click of Try now still sends the text to go on at once, and only that one", async (context) => {
  const cut = await cutAtLimit(context);
  cut.page().click();
  await cut.look(1, 2);
  const waiting = Number(cut.rows("select id from delivery where bot = 2 and state = 'waiting'").flat()[0]);
  assert.equal(cut.queue().tryNow(waiting), true);
  await cut.look(1, 2);
  await cut.advance(spaceMilliseconds * 3);
  assert.deepEqual(cut.goOns(), [0, 1]);
});

test("at a limit, a card that goes on after a crash waits too", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  await cut.crash(1);
  const until = base.clock.now + hour;
  base.write(`insert into agent_limit (agent, since_ms, until_ms) values ('claude', ${base.clock.now}, ${until})`);
  assert.deepEqual(cut.page().click(), [1]);
  await base.look(1);
  await base.advance(until + grace - 1000 - base.clock.now);
  assert.equal(cut.sentTo(1).length, 0);
  await base.advance(2000);
  assert.equal(cut.sentTo(1).length, 1);
});

test("what waited goes after, in order", async (context) => {
  const cut = await working(context, [1]);
  ["two", "three"].forEach((text) => cut.fromUser(text, 1));
  cut.lose(1);
  await cut.look(1);
  cut.page().click();
  cut.openBot(1);
  for (const text of [goOnStart, "two", "three"]) {
    await cut.look(1);
    assert.match(cut.sentTo(1).at(-1) ?? "", new RegExp(text.slice(0, 20)));
    cut.receives(1);
    await cut.look(1);
    cut.tell(1, reply("ready"), complete);
    cut.status(1, "done");
    await cut.look(1);
    await cut.advance(5000);
  }
  assert.equal(cut.sentTo(1).length, 3);
});

test("a queue goes by itself after the crash, and the turn that was cut goes on later: in the middle of the queue, or after its end", async (context) => {
  for (const clicksAfter of [1, 2]) {
    const cut = await working(context, [1]);
    ["two", "three"].forEach((text) => cut.fromUser(text, 1));
    await cut.crash(1);
    const answers = async () => {
      cut.receives(1);
      await cut.look(1);
      cut.tell(1, reply("ready"), complete);
      cut.status(1, "done");
      await cut.look(1);
      await cut.advance(5000);
    };
    assert.match(cut.sentTo(1)[0] ?? "", /two/);
    if (clicksAfter === 2) await answers();
    assert.deepEqual([cut.cut(), cut.page().click()], [[1], [1]]);
    assert.equal(cut.sentTo(1).length, clicksAfter);
    for (let turn = cut.sentTo(1).length; turn <= 3; turn += 1) {
      await answers();
      await cut.look(1);
    }
    const order = cut.sentTo(1).map((text) => ["work of maple", "two", "three"].find((word) => text.includes(word)));
    assert.deepEqual(order, clicksAfter === 1 ? ["two", "work of maple", "three"] : ["two", "three", "work of maple"]);
  }
});

test("only a new direct message of the user takes the turn out of the list, and not one of a bot, of a card or one sent again", async (context) => {
  const cut = await working(context, [1]);
  await cut.crash(1);
  const add = (author: string, extra: string, delivery = "") => {
    cut.write(`insert into message (project, author, text, created_ms${extra ? ", author_bot" : ""}) values (1, '${author}', 'later', ${cut.clock.now}${extra})`);
    cut.write(`insert into delivery (message, project, bot${delivery ? ", state, ended_ms" : ""}) select max(id), 1, 1${delivery} from message`);
  };
  add("bot", ", 2");
  assert.deepEqual(cut.cut(), [1]);
  add("user", "", `, 'cancelled', ${cut.clock.now}`);
  assert.deepEqual(cut.cut(), [1]);
  add("user", "");
  assert.deepEqual(cut.cut(), []);
  cut.write("update delivery set repeated_as = (select max(id) from message) where id = 2");
  assert.deepEqual(cut.cut(), [1]);
});

test("a text to go on that is cut too still names the first message", async (context) => {
  const cut = await working(context, [1]);
  await cut.crash(1);
  cut.page().click();
  const [text] = cut.waiting(1);
  await cut.look(1);
  cut.receives(1);
  await cut.look(1);
  await cut.advance(61_000);
  await cut.crash(1);
  assert.deepEqual(cut.page().click(), [1 + 1]);
  assert.deepEqual(cut.rows("select text from message order by id desc limit 1").flat(), [text]);
});

test("the text names the author, the hour and the first words, on one line between quotes", () => {
  const written = { bot: "biscuit", writtenAtMilliseconds: 0 };
  const text = goOnAfterCrashText({ ...written, author: "bot", text: `Fix "this"\nand ${"😀".repeat(200)}` });
  assert.ok(text.includes(`from the bot biscuit, written at 1970-01-01T00:00:00.000Z. It begins with "Fix \\"this\\" and ${"😀".repeat(105)}…".`), text);
  assert.equal(text.split("\n").length, 2);
  assert.match(goOnAfterCrashText({ ...written, author: "user", text: " " }), /from the user, .* It has no text\./);
  assert.match(goOnAfterCrashText({ ...written, author: "app", text: "a" }), /from the app, /);
});

test("what the user stopped, a removed bot, an archived one, one that ended alone and one to which the user wrote after are left out", async (context) => {
  const cut = await working(context, [1, 2, 3, 4, 5]);
  cut.tell(1, interrupted);
  cut.status(1, "idle");
  await cut.look(1);
  await cut.advance(3000);
  cut.lose(3, false);
  cut.openBot(3);
  await cut.look(3);
  await cut.crash(1, 2, 4, 5);
  assert.deepEqual(cut.cut(), [2, 4, 5]);
  cut.team().sessions.startRemoval(2, cut.clock.now);
  assert.deepEqual(cut.cut(), [4, 5]);
  cut.fromUser("newer", 4);
  await cut.look(4);
  assert.deepEqual(cut.cut(), [5]);
  cut.write("update bot set is_on = 0, pinned_ms = null, archived_ms = 5 where id = 5");
  assert.deepEqual(cut.cut(), []);
  cut.write("update bot set archived_ms = null where id = 5");
  cut.team().inbox.repeat(Number(cut.rows("select id from delivery where bot = 5").flat()[0]), cut.clock.now);
  assert.deepEqual(cut.open(), []);
});

test("Send again still works for one alone, before the click, and after it gives the message that already went", async (context) => {
  const cut = await working(context, [1, 2]);
  await cut.crash(1, 2);
  const repeat = (delivery: number) => cut.team().inbox.repeat(delivery, cut.clock.now);
  assert.equal(repeat(1).kind, "sent");
  assert.deepEqual(cut.cut(), [2]);
  cut.page().click();
  assert.deepEqual([cut.waiting(1), cut.waiting(2).map((text) => String(text).startsWith(goOnStart))], [["work of maple"], [true]]);
  assert.equal(repeat(2).kind, "sent");
  assert.equal(cut.waiting(2).length, 1);
});

test("a message without a proof stays apart, and a bot in another conversation is left out", async (context) => {
  const cut = await working(context, [1, 2]);
  cut.talk(1).length = 0;
  [1, 2].forEach((bot) => cut.lose(bot));
  const session = cut.team().sessions.begin(2, "another", cut.clock.now);
  assert.ok(session);
  await cut.look(1, 2);
  assert.deepEqual([cut.states()[0], cut.cut()], ["unconfirmed", []]);
});

test("a bot that is off stays in the list, and goes on by a later click, after the ones that still wait", async (context) => {
  const cut = await working(context, [1, 2, 3]);
  await cut.crash(1, 2, 3);
  cut.team().sessions.turnOff(2, null, cut.clock.now);
  const first = cut.page();
  assert.deepEqual(first.shown[0]?.turns.map(({ bot, stays }) => [bot, stays]), [[1, null], [2, "botOff"], [3, null]]);
  assert.deepEqual([first.click(), cut.cut(), cut.waiting(2)], [[1, 3], [2], []]);
  cut.write("update bot set is_on = 1 where id = 2");
  assert.deepEqual([first.click(), first.click(), cut.open(), cut.waiting(2).length], [[2], [], [], 1]);
  const { now } = cut.clock;
  assert.deepEqual(cut.rows("select bot, next_ms from delivery where continues is not null order by next_ms"), [[1, now], [3, now + spaceMilliseconds], [2, now + 2 * spaceMilliseconds]]);
});

test("a click takes only the cuts that the page showed", async (context) => {
  const cut = await working(context, [1, 2]);
  [1, 2].forEach((bot) => cut.lose(bot));
  await cut.look(1);
  const early = cut.page();
  await cut.look(2);
  assert.deepEqual([early.click(), cut.cut(), cut.page().click()], [[1], [2], [2]]);
});

test("a server that starts again in the middle goes on from where it was", async (context) => {
  const cut = await working(context, [1, 2]);
  await cut.crash(1, 2);
  cut.page().click();
  await cut.look(1, 2);
  await cut.stop();
  await cut.start();
  await cut.look(1, 2);
  assert.deepEqual([cut.sentTo(1).length, cut.sentTo(2).length, cut.page().shown], [1, 0, []]);
  await cut.advance(spaceMilliseconds);
  await cut.look(1, 2);
  assert.deepEqual([cut.sentTo(1).length, cut.sentTo(2).length], [1, 1]);
});

test("after a pause longer than the times, the bots still go one every 20 s", async (context) => {
  const cut = await working(context, [1, 2, 3]);
  await cut.crash(1, 2, 3);
  cut.team().queue.pause(cut.clock.now);
  cut.page().click();
  await cut.advance(spaceMilliseconds * 6);
  cut.write("update team set paused_ms = null");
  const sent = () => [1, 2, 3].filter((bot) => cut.sentTo(bot).length).length;
  await cut.look(1, 2, 3);
  const counts = [sent()];
  for (const wait of [spaceMilliseconds - 1, 1, spaceMilliseconds]) {
    await cut.advance(wait);
    counts.push(sent());
  }
  assert.deepEqual(counts, [1, 1, 2, 3]);
});

test("the text to go on is no message of the user for an approval", async (context) => {
  const cut = await working(context, [1]);
  await cut.crash(1);
  cut.write("update message set request = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' where id = 1");
  cut.page().click();
  await cut.look(1);
  cut.receives(1);
  await cut.look(1);
  const approvals = userApprovalsIn(cut.path);
  assert.deepEqual([approvals.listed, approvals.goOn], [["work of maple"], { kind: "messageNotFromPage" }]);
});

test("a restored copy doesn't offer a crash that may have been continued after it", async (context) => {
  const cut = await working(context, [1]);
  await cut.crash(1);
  await cut.stop();
  const database = new DatabaseSync(cut.path);
  database.exec("update team set is_copy = 1");
  database.close();
  await cut.start();
  assert.deepEqual([cut.open(), cut.rows("select closed_ms is not null from crash")], [[], [[1]]]);
});

test("the user closes the line, and each bot keeps its own", async (context) => {
  const cut = await working(context, [1, 2]);
  await cut.crash(1, 2);
  const old = cut.page();
  assert.deepEqual([cut.page().close(1), cut.page().close(1), cut.page().close(9), cut.open()], ["closed", "closed", "notFound", []]);
  assert.deepEqual(old.click(), []);
  assert.deepEqual(cut.team().inbox.troubles(cut.clock.now).ended.map(({ bot }) => bot), [1, 2]);
});

test("two crashes have two lists, and terminals found up to a minute apart have one", async (context) => {
  const cut = await working(context, [1, 2, 3]);
  await cut.crash(1);
  cut.clock.now += 50_000;
  await cut.crash(2);
  cut.clock.now += 61_000;
  await cut.crash(3);
  assert.deepEqual(cut.open().map(({ turns }) => turns.map(({ bot }) => bot)), [[1, 2], [3]]);
});

test("a card that was cut goes on by a new start and no loose message, once, and a card that changed is left to the user", async (context) => {
  for (const isChanged of [false, true]) {
    const base = await started(context);
    const cut = crashing(base, base.identityOf);
    await cut.crash(1);
    const [crash] = cut.open();
    assert.deepEqual(crash?.turns.map(({ bot, run }) => [bot, run?.id]), [[1, 1]]);
    if (isChanged) base.ask({ kind: "edit", title: "Another title" } as never);
    const page = cut.page();
    assert.deepEqual(page.shown[0]?.turns.map(({ stays }) => stays), [isChanged ? "cardChanged" : null]);
    assert.deepEqual([page.click(), page.click(), cut.cut()], isChanged ? [[], [], [1]] : [[1], [], []]);
    assert.deepEqual(base.rows("select state from card_run order by id"), isChanged ? [["interrupted"]] : [["interrupted"], ["open"]]);
    const texts = cut.waiting(1);
    assert.equal(texts.length, isChanged ? 0 : 1);
    if (isChanged) continue;
    assert.match(String(texts[0]), /^Your last turn on this card was cut/);
    await base.look(1);
    assert.equal(cut.sentTo(1).length, 1);
  }
});

test("a card that was cut and a message of the same bot go on in one turn each: the card first, and never as a loose message", async (context) => {
  const base = await started(context);
  base.fromUser("another subject", 1);
  const cut = crashing(base, base.identityOf);
  cut.lose(1);
  await base.look(1);
  cut.page().click();
  const texts = cut.waiting(1);
  assert.deepEqual([texts.length, texts[0], String(texts[1]).startsWith("Your last turn on this card was cut")], [2, "another subject", true]);
  base.openBot(1);
  await base.look(1);
  assert.match(cut.sentTo(1)[0] ?? "", /Your last turn on this card was cut/);
  assert.equal(base.rows("select 1 from message where text like 'Your turn on one message was cut%'").length, 0);
});

test("a card that the user took out of Doing before the crash isn't started again", async (context) => {
  for (const place of ["done", "backlog"]) {
    const base = await started(context);
    base.write(`update card set place = '${place}'`);
    const cut = crashing(base, base.identityOf);
    await cut.crash(1);
    const page = cut.page();
    assert.deepEqual([page.shown[0]?.turns.map(({ stays }) => stays), page.click(), base.rows("select place from card"), base.rows("select state from card_run")], [["cardChanged"], [], [[place]], [["interrupted"]]]);
  }
});

test("a card with a newer run, started by anyone, leaves the list", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  await cut.crash(1);
  assert.deepEqual(cut.cut(), [1]);
  base.startCard(1);
  assert.deepEqual([cut.cut(), base.rows("select state from card_run order by id")], [[], [["interrupted"], ["open"]]]);
});

test("the reason of a card is read once for many states, and again after a change of the card, its Check or the bot, without waiting for a write", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  await cut.crash(1);
  let readings = 0;
  const runs = createRuns(base.team().board, () => base.clock.now, base.identityOf, "/t/bin/guild");
  const refusalOf: typeof runs.refusalOf = (...asked) => {
    readings += 1;
    return runs.refusalOf(...asked);
  };
  const crashes = createCrashes({ store: base.team().crashes, runs: { start: runs.start, refusalOf }, boardRevision: () => base.team().boardPage.revision(), onChange: () => undefined, now: () => base.clock.now });
  const states = () => {
    const [last] = Array.from({ length: 10 }, () => crashes.open()[0]?.turns[0]?.stays).toReversed();
    return [last, readings];
  };
  // Another connection holds the lock of the writes.
  const writer = new DatabaseSync(base.path);
  writer.exec("begin immediate");
  assert.deepEqual(states(), [null, 1]);
  writer.exec("rollback");
  writer.close();
  base.ask({ kind: "edit", title: "Another title" } as never);
  assert.deepEqual(states(), ["cardChanged", 2]);
  base.saveCheck("true");
  assert.deepEqual(states(), ["cardChanged", 3]);
  base.team().sessions.turnOff(1, null, base.clock.now);
  assert.deepEqual(states(), ["botOff", 3]);
  base.write("update bot set is_on = 1");
  assert.deepEqual(states(), ["cardChanged", 4]);
});

test("a cut isn't a failure of the bot, and another end of the terminal is", async (context) => {
  for (const isLost of [true, false]) {
    const base = await started(context);
    const cut = crashing(base, base.identityOf);
    cut.lose(1, isLost);
    await base.look(1);
    const [run] = endedRunsIn(base.path);
    assert.deepEqual([run?.state, run && failuresToTell([run, run, run].map((one) => ({ ...one, isStartedByUser: false })))], ["interrupted", isLost ? null : 3]);
  }
});

test("a card whose Check isn't confirmed stays in the list", async (context) => {
  const base = await started(context, 1, { check: "true" });
  const cut = crashing(base, () => "another folder");
  await cut.crash(1);
  const page = cut.page();
  assert.deepEqual([page.shown[0]?.turns.map(({ stays }) => stays), page.click(), cut.cut()], [["checkNotConfirmed"], [], [1]]);
});

test("only the death or the stop of hc is a crash, never a terminal that ended alone, was closed or is unknown", async (context) => {
  const ends = [["serverDied", true], ["serverStopped", true], ["exited", false], ["killed", false], [null, false]] as const;
  for (const [reason, isCrash] of ends) {
    const { start, terminals, rows } = await sessionWorld(context);
    const sessions = await start();
    await sessions.turnOn(1);
    if (reason) terminals.finish("t1", { reason, exitCode: null });
    if (!reason) terminals.change("t1", { session: { address: { machine: null, terminal: "other" }, createdAtMilliseconds: 1 } });
    await sessions.look(1);
    assert.deepEqual(rows("select crash from session where id = 1"), [[isCrash ? 1 : null]], String(reason));
  }
  const { start, rows } = await sessionWorld(context);
  const sessions = await start();
  await sessions.turnOn(1);
  await sessions.turnOff(1);
  assert.deepEqual(rows("select count(*) from crash"), [[0]]);
});

test("the Inbox names the crash, its bots and its cards, and nothing without one", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  const { inbox, waits } = base.team();
  const read = () => createInboxLines({ store: inbox, waits, crashes: cut.page(), user: null, isConnected: () => true, agents: () => [], now: () => base.clock.now })({ bots: [], queue: { bots: [] } });
  assert.equal("crashes" in read(), false);
  const since = base.clock.now;
  await cut.crash(1);
  assert.deepEqual(read().crashes, [{ crash: 1, sinceMilliseconds: since, turns: [{ bot: 1, delivery: 1, card: 1, title: "Example", message: null, stays: null }] }]);
});

test("the Inbox has the author and the first words of a message that was cut, also when the text to go on was cut too", async (context) => {
  const cut = await working(context, [1, 2]);
  cut.write("update message set author = 'bot', author_bot = 2, text = 'Look at\n' || printf('%.5000c', 'x') where id = 1");
  await cut.crash(1, 2);
  const { inbox, waits } = cut.team();
  const messages = () => createInboxLines({ store: inbox, waits, crashes: cut.page(), user: null, isConnected: () => true, agents: () => [], now: () => cut.clock.now })({ bots: [], queue: { bots: [] } }).crashes?.flatMap(({ turns }) => turns.map(({ card, title, message }) => [card, title, message]));
  const first = [null, null, { author: "bot", bot: "biscuit", firstWords: `Look at ${"x".repeat(112)}…` }];
  assert.deepEqual(messages(), [first, [null, null, { author: "user", bot: null, firstWords: "work of biscuit" }]]);
  cut.page().click();
  await cut.look(1);
  cut.receives(1);
  await cut.look(1);
  await cut.advance(61_000);
  await cut.crash(1);
  assert.deepEqual(messages(), [first]);
});

test("the routes take only a list of cuts, and give what goes on", () => {
  const asked: unknown[] = [];
  const crashes = { open: () => [], goOn: (crash: number, cuts: readonly number[]) => (asked.push([crash, cuts]), [2]), close: (crash: number) => (crash === 4 ? "closed" : "notFound") } as const;
  const post = (action: string, id: string, body: unknown = null) => {
    const route = inboxRoutes({} as never, crashes).find(({ pattern }) => pattern === `/api/team/inbox/crashes/:id/${action}`) ?? assert.fail();
    return route.answer({ parameters: { id }, body } as never) as { readonly status: number; readonly body?: unknown };
  };
  assert.deepEqual(post("go-on", "4", { cuts: [1, 2] }), { status: 200, body: { goesOn: [2] } });
  for (const body of [null, {}, { cuts: 1 }, { cuts: ["1"] }, { cuts: [0] }, { cuts: Array.from({ length: 1001 }, () => 1) }]) assert.equal(post("go-on", "4", body).status, 400);
  assert.deepEqual([asked, post("done", "4").status, post("done", "5").status], [[[4, [1, 2]]], 204, 404]);
});

test("a crash right after the user closed another one has a list of its own", async (context) => {
  const cut = await working(context, [1, 2]);
  await cut.crash(1);
  assert.equal(cut.page().close(1), "closed");
  cut.clock.now += 10_000;
  await cut.crash(2);
  assert.deepEqual(cut.open().map(({ id, turns }) => [id, turns.map(({ bot }) => bot)]), [[2, [2]]]);
});

test("a click starts no card that the page didn't show, and none of a bot that is off", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  await cut.crash(1);
  assert.deepEqual(cut.page().goOn(1, []), []);
  assert.deepEqual(base.rows("select state from card_run order by id"), [["interrupted"]]);
  cut.page();
  base.team().sessions.turnOff(1, null, base.clock.now);
  assert.deepEqual(cut.page().click(), []);
  assert.deepEqual(base.rows("select state from card_run order by id"), [["interrupted"]]);
});
