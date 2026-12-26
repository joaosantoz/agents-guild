import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createCrashes, goOnAfterCrashText } from "../server/core/team/crashes.ts";
import { createInboxLines } from "../server/core/team/inbox-lines.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { spaceMilliseconds } from "../server/core/team/usage-limits.ts";
import { inboxRoutes } from "../server/http/inbox.ts";
import { reply, started } from "./card-world.ts";
import { complete, deliveringWorld, interrupted } from "./delivering-world.ts";
import { world as sessionWorld } from "./team-world.ts";

type Base = Pick<Awaited<ReturnType<typeof deliveringWorld>>, "team" | "clock" | "terminals" | "terminalOf" | "openBot" | "look" | "rows" | "advance" | "status">;
const names = ["maple", "biscuit", "pebble", "cedar", "daisy", "ember", "flint", "grove"];
const all = names.map((_name, index) => index + 1);

function crashing(world: Base, identityOf: (folder: string) => string | null = () => null) {
  const start = () => createRuns(world.team().board, () => world.clock.now, identityOf, "/t/bin/guild").start;
  const page = () => createCrashes({ store: world.team().crashes, start: start(), onChange: () => undefined, now: () => world.clock.now });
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
  await cut.crash(...all);
  const [crash] = cut.open();
  assert.deepEqual([cut.open().length, cut.cut()], [1, all]);
  const id = crash?.id ?? 0;
  const pages = [cut.page(), cut.page()];
  assert.deepEqual([pages[0]?.goOn(id), pages[0]?.goOn(id), pages[1]?.goOn(id)], ["continued", "continued", "continued"]);
  assert.deepEqual([cut.open(), all.map((bot) => cut.waiting(bot))], [[], all.map(() => [goOnAfterCrashText])]);
  await cut.look(...all);
  assert.deepEqual(all.map((bot) => cut.sentTo(bot).length), [1, 0, 0, 0, 0, 0, 0, 0]);
  await cut.advance(spaceMilliseconds - 1);
  assert.equal(all.filter((bot) => cut.sentTo(bot).length).length, 1);
  await cut.advance(1);
  assert.equal(all.filter((bot) => cut.sentTo(bot).length).length, 2);
  await cut.advance(spaceMilliseconds * 7);
  all.forEach((bot) => assert.deepEqual([cut.sentTo(bot).length, cut.sentTo(bot)[0]?.includes(goOnAfterCrashText)], [1, true]));
  assert.deepEqual(cut.team().inbox.troubles(cut.clock.now).ended, []);
  assert.equal(pages[0]?.goOn(99), "notFound");
});

test("what waited goes after, in order", async (context) => {
  const cut = await working(context, [1]);
  ["two", "three"].forEach((text) => cut.fromUser(text, 1));
  cut.lose(1);
  await cut.look(1);
  cut.page().goOn(cut.open()[0]?.id ?? 0);
  cut.openBot(1);
  for (const text of [goOnAfterCrashText, "two", "three"]) {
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

test("what the user stopped, a bot that is off, one that ended alone and one with something newer are left out", async (context) => {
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
  cut.team().sessions.turnOff(2, null, cut.clock.now);
  assert.deepEqual(cut.cut(), [4, 5]);
  cut.fromUser("newer", 4);
  await cut.look(4);
  assert.deepEqual(cut.cut(), [5]);
  cut.team().inbox.repeat(Number(cut.rows("select id from delivery where bot = 5").flat()[0]), cut.clock.now);
  assert.deepEqual(cut.open(), []);
});

test("Send again still works for one alone, before the click, and after it gives the message that already went", async (context) => {
  const cut = await working(context, [1, 2]);
  await cut.crash(1, 2);
  const id = cut.open()[0]?.id ?? 0;
  const repeat = (delivery: number) => cut.team().inbox.repeat(delivery, cut.clock.now);
  assert.equal(repeat(1).kind, "sent");
  assert.deepEqual(cut.cut(), [2]);
  cut.page().goOn(id);
  assert.deepEqual([cut.waiting(1), cut.waiting(2)], [["work of maple"], [goOnAfterCrashText]]);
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

test("the list waits until the end of each turn is known, and nothing goes before", async (context) => {
  const cut = await working(context, [1, 2]);
  [1, 2].forEach((bot) => cut.lose(bot));
  await cut.look(1);
  assert.deepEqual([cut.open(), cut.page().goOn(1), cut.waiting(1)], [[], "notSettled", []]);
  await cut.look(2);
  assert.deepEqual([cut.cut(), cut.page().goOn(1)], [[1, 2], "continued"]);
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
    page.goOn(crash?.id ?? 0);
    page.goOn(crash?.id ?? 0);
    assert.deepEqual(base.rows("select state from card_run order by id"), isChanged ? [["interrupted"]] : [["interrupted"], ["open"]]);
    const texts = cut.waiting(1);
    assert.equal(texts.length, isChanged ? 0 : 1);
    if (isChanged) continue;
    assert.match(String(texts[0]), /^Your last turn on this card was cut/);
    await base.look(1);
    assert.equal(cut.sentTo(1).length, 1);
  }
});

test("only the death or the stop of hc, or a terminal that it doesn't know anymore, is a crash", async (context) => {
  const ends = [["serverDied", true], ["serverStopped", true], ["exited", false], ["killed", false], [null, true]] as const;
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

function ask(kind: string) {
  const route = inboxRoutes({} as never, { goOn: (crash: number) => (assert.equal(crash, 4), kind) } as never).find(({ pattern }) => pattern === "/api/team/inbox/crashes/:id/go-on") ?? assert.fail();
  return route.answer({ parameters: { id: "4" }, body: null } as never);
}

test("the Inbox names the crash, its bots and its cards, and nothing without one", async (context) => {
  const base = await started(context);
  const cut = crashing(base, base.identityOf);
  const { inbox, waits, crashes } = base.team();
  const read = () => createInboxLines({ store: inbox, waits, crashes, user: null, isConnected: () => true, agents: () => [], now: () => base.clock.now })({ bots: [], queue: { bots: [] } });
  assert.equal("crashes" in read(), false);
  const since = base.clock.now;
  await cut.crash(1);
  assert.deepEqual(read().crashes, [{ crash: 1, sinceMilliseconds: since, turns: [{ bot: 1, delivery: 1, card: 1 }] }]);
});

test("the route gives each answer", () => {
  assert.deepEqual(["continued", "notFound", "notSettled"].map((kind) => (ask(kind) as { readonly status: number }).status), [204, 404, 409]);
});
