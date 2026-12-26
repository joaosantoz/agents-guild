import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CardRequest } from "../server/core/team/board.ts";
import { createBoard } from "../server/core/team/board.ts";
import { failuresToSay, hasTooManyWaits } from "../server/core/team/run-counts.ts";
import { runReasons } from "../server/core/ports/runs.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { reply, started } from "./card-world.ts";
import { complete } from "./delivering-world.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const [maple, biscuit] = [1, 2];
const key = (number: number) => ({ project: 1, number });
const toDone: CardRequest = { kind: "move", place: "done", before: null };
const toDoing: CardRequest = { kind: "move", place: "doing", before: null };

// Card 1 of maple is in its turn. The cards after it have no bot.
async function world(context: TestContext, { others = 1, isByBot = false } = {}) {
  const team = await started(context);
  const board = () => createBoard(team.team().board, () => team.clock.now);
  Array.from({ length: others }).forEach(() => board().create({ kind: "user" }, { project: 1, title: "Other", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null }));
  if (isByBot) {
    assert.equal(team.team().board.setStarter(biscuit, true, 1).kind, "changed");
    team.write(`update card_run set started_by = ${biscuit}`);
  }
  const runs = () => team.rows("select state, is_wait, continues, started_by from card_run order by id");
  const lastRun = () => Number(team.rows("select max(id) from card_run").flat()[0]);
  const list = () => team.team().waits.waitsFor(key(1)).map(({ number }) => number);
  const waits = async (waitsFor = 2) => {
    team.gives("waiting", "its design", { run: lastRun(), card: 1, waitsFor });
    await team.ends(reply("Later"), complete);
  };
  const receives = async () => {
    await team.look(maple);
    team.receives(maple);
    await team.look(maple);
  };
  const sentTo = (bot: number) => team.rows(`select message.text from message join delivery on delivery.message = message.id where message.author = 'app' and delivery.bot = ${bot} order by message.id`).flat().map(String);
  const restart = async () => {
    await team.stop();
    await team.start();
    team.followResults();
  };
  const reasons = () => team.rows("select reason from card_run where reason is not null").flat();
  return { ...team, board, runs, lastRun, list, waits, receives, sentTo, restart, reasons };
}

test("a wait for another card goes on by itself once when that card ends, also after a restart", async (context) => {
  const { waits, runs, list, restart, ask, sentTo, place, history, team } = await world(context);
  await waits();
  assert.deepEqual([runs(), list(), place(), sentTo(maple).length], [[["not finished", 1, null, null], ["open", 0, 1, null]], [2], "doing", 1]);
  assert.deepEqual(history().slice(-2), ["maple gave a result: waiting", "maple made it wait for ONE-2"]);
  await restart();
  ask(toDone, 2);
  ask(toDoing, 2);
  ask(toDone, 2);
  assert.equal(sentTo(maple).length, 2);
  assert.match(sentTo(maple)[1] ?? "", /^You stopped this card to wait for ONE-2\. The wait is over: [^]*<card-last-result bot="maple" result="waiting">\nits design\n[^]*--run 2 done/);
  assert.deepEqual([list(), team().inbox.questions()], [[2], []]);
});

test("the board says which card it waits for and since when, and the Inbox has nothing", async (context) => {
  const { waits, team, clock } = await world(context);
  await waits();
  const [work] = team().works.works({ project: 1, cards: [1] });
  assert.ok(work && work.waitsSinceMilliseconds !== null && work.waitsSinceMilliseconds <= clock.now);
  assert.deepEqual([work.waitsFor.map(({ number }) => number), team().waits.endedWaits(), team().inbox.questions()], [[2], [], []]);
});

const waitedTooMuch = `${runReasons.waitNotSaved}, ONE-2: the card stopped 5 times to wait without being done, so only the user can start it now`;

for (const isByBot of [false, true]) {
  test(`the fifth wait in a row ends at once with its reason and a line in the Inbox, with a restart in the middle, for a card that ${isByBot ? "a bot" : "the user"} started`, async (context) => {
    const { waits, runs, rows, lastRun, ask, receives, restart, sentTo, team, clock } = await world(context, { isByBot });
    const lines = () => team().waits.endedWaits().map(({ number, reason }) => [number, reason]);
    for (const count of [1, 2, 3, 4]) {
      await waits();
      assert.equal(lastRun(), count + 1);
      if (count === 2) await restart();
      ask(toDone, 2);
      await receives();
      ask(toDoing, 2);
    }
    assert.deepEqual(lines(), []);
    await waits();
    const starter = isByBot ? biscuit : null;
    assert.deepEqual(runs(), [...Array.from({ length: 5 }, (_, index) => ["not finished", 1, index === 0 ? null : index, starter]), ["interrupted", 0, 5, starter]]);
    assert.deepEqual([rows("select reason, ended_by from card_run where id = 6"), lines()], [[[waitedTooMuch, "app"]], [[1, waitedTooMuch]]]);
    ask(toDone, 2);
    assert.deepEqual([lastRun(), sentTo(maple).length], [6, 5]);
    assert.equal(sentTo(biscuit).length, isByBot ? 5 : 0);
    if (isByBot) assert.match(sentTo(biscuit).at(-1) ?? "", /^ONE-1, which you started for maple, was interrupted\.\nReason: [^\n]*, so only the user can start it now\nTo read the card/);
    team().board.startRun(key(1), "only to read the counts", ({ endedRuns }) => {
      assert.deepEqual([endedRuns.length, failuresToSay(endedRuns), hasTooManyWaits(endedRuns), hasTooManyWaits(endedRuns.slice(0, 5))], [6, null, true, false]);
      return { kind: "cardNotFound" };
    }, clock.now);
  });
}

test("the new run counts in the limits of the bot that started the first one, who is told once for each", async (context) => {
  const { waits, rows, sentTo, team } = await world(context, { isByBot: true });
  await waits();
  assert.deepEqual(rows(`select count(*), count(*) filter (where ended_ms is null) from card_run where started_by = ${biscuit}`), [[2, 1]]);
  assert.equal(team().board.permissions(biscuit)?.openStarts, 1);
  assert.equal(sentTo(biscuit).length, 1);
  assert.match(sentTo(biscuit)[0] ?? "", /^ONE-1, which you started for maple, waits for ONE-2: "its design"\. These words are of maple\. The app starts it again when ONE-2 is done, so you don't have to\./);
});

test("a wait that can't begin says why on the card and starts nothing", async (context) => {
  const cases: readonly (readonly [string, boolean, (its: Awaited<ReturnType<typeof world>>) => void])[] = [
    ["it isn't on the board anymore", false, ({ ask }) => ask({ kind: "remove" }, 2)],
    ["it waits for this card", false, ({ team }) => assert.equal(team().waits.change(key(2), 1, () => ({ kind: "add" }), 1), "changed")],
    ["the card has no approval", false, ({ ask }) => ask({ kind: "unapprove" })],
    ["the card changed after its approval", false, ({ ask }) => ask({ kind: "edit", details: "Nobody approved this" })],
    ["the bot is being removed", false, ({ write }) => write(`update bot set removing_ms = 1 where id = ${maple}`)],
    ["the bot lost the permission", true, ({ write }) => write("delete from permission")],
  ];
  for (const [why, isByBot, change] of cases) {
    const its = await world(context, { isByBot });
    its.gives("waiting", "its design", { waitsFor: 2 });
    change(its);
    await its.ends(reply("Later"), complete);
    assert.deepEqual([its.rows("select state from card_run order by id").flat(), its.reasons(), its.place(), its.list()], [["not finished", "interrupted"], [`${runReasons.waitNotSaved}, ONE-2: ${why}`], "doing", []], why);
    assert.equal(its.team().waits.endedWaits().length, 1);
    assert.equal(its.sentTo(maple).length, 1);
    if (isByBot) assert.deepEqual(its.sentTo(biscuit).map((text) => /was interrupted\.\nReason: .*lost the permission/.test(text)), [true]);
  }
});

test("an approval that a bot recorded lets the card go on, unless it waits for the user, the user took it back or the starter recorded it", async (context) => {
  const cases = [
    { recorder: maple, text: "ONE-1 yes", ofUser: [], why: null },
    { recorder: maple, text: "yes", ofUser: ["confirmApproval"], why: null },
    { recorder: maple, text: "yes", ofUser: [], why: "the card has no approval" },
    { recorder: maple, text: "yes", ofUser: ["confirmApproval", "unapprove"], why: "the card has no approval" },
    { recorder: biscuit, text: "ONE-1 yes", ofUser: [], why: "the bot that started it recorded its approval" },
  ] as const;
  for (const { recorder, text, ofUser, why } of cases) {
    const its = await world(context, { isByBot: true });
    its.gives("waiting", "its design", { waitsFor: 2 });
    its.ask({ kind: "unapprove" });
    its.clock.now += 1000;
    const saved = its.team().queue.saveUserMessage({ request: crypto.randomUUID(), project: 1, to: [recorder], text, quoted: null }, its.clock.now);
    const message = saved.kind === "saved" ? saved.message : assert.fail(saved.kind);
    its.write(`insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'said', id, 'message', 1, 2 from delivery where message = ${message}`);
    its.write(`update delivery set state = 'finished', session = (select max(id) from session where bot = delivery.bot), mark = 'said', sending_ms = 1, arrived_ms = 2, ended_ms = 3 where message = ${message}`);
    assert.equal(its.team().board.setRecorder(recorder, true, 1), "changed");
    assert.equal(its.board().record(recorder, key(1), its.read(1).version, message).kind, "changed");
    ofUser.forEach((kind) => its.ask(kind === "unapprove" ? { kind } : { kind, change: its.read(1).waitingApproval?.change ?? 0 }));
    await its.ends(reply("Later"), complete);
    its.ask(toDone, 2);
    assert.deepEqual([its.reasons(), its.sentTo(maple).length], why ? [[`${runReasons.waitNotSaved}, ONE-2: ${why}`], 1] : [[], 2], `${recorder} ${text} ${ofUser.join(" ")}`);
  }
});

test("a card that failed twice before its wait goes on with the text that says to ask for help", async (context) => {
  const its = await world(context);
  [-2, -1].forEach((id) => its.write(`insert into card_run (id, card, project, bot, card_version, started_ms, started_by, state, ended_by, reason, ended_ms, after_change, step) select ${id}, card, project, bot, card_version, 1, ${biscuit}, 'failed', 'app', 'example', 2, 1, ${id + 1000} from card_run where id = 1`));
  its.write(`update card_run set started_by = ${biscuit} where id = 1`);
  assert.equal(its.team().board.setStarter(biscuit, true, 1).kind, "changed");
  await its.waits();
  its.ask(toDone, 2);
  assert.match(its.sentTo(maple).at(-1) ?? "", /^You stopped this card to wait for ONE-2\.[^]*\nThis card failed 2 times in a row\. /);
});

test("a card that ends between the command and the end of the turn lets it go on at once", async (context) => {
  const { gives, ends, ask, sentTo, runs } = await world(context);
  gives("waiting", "its design", { waitsFor: 2 });
  ask(toDone, 2);
  await ends(reply("Later"), complete);
  assert.deepEqual([sentTo(maple).length, runs().length], [2, 2]);
});

test("a removed card keeps the wait and asks the user, and taking the approval back ends it", async (context) => {
  const removed = await world(context);
  await removed.waits();
  removed.ask({ kind: "remove" }, 2);
  assert.deepEqual([removed.state(), removed.team().waits.waiting(1)[0]?.waitsFor.map(({ isRemoved }) => isRemoved), removed.sentTo(maple).length], ["not finished", [true], 1]);
  const taken = await world(context);
  await taken.waits();
  taken.ask({ kind: "unapprove" });
  taken.ask(toDone, 2);
  assert.deepEqual([taken.reasons(), taken.sentTo(maple).length], [[runReasons.approvalTaken], 1]);
});

test("the new line of the list isn't a change after the approval, and keeps the Check and what the user put there", async (context) => {
  const its = await world(context, { others: 2 });
  assert.equal(its.team().waits.change(key(1), 3, () => ({ kind: "add" }), 1), "changed");
  its.saveCheck("true");
  const check = its.team().board.check(key(1))?.id;
  await its.waits();
  assert.deepEqual([its.list(), its.read(1).approval?.changedSince, its.team().board.check(key(1))?.id], [[3, 2], [], check]);
  assert.deepEqual(its.rows("select check_at_start from card_run where id = 2"), [[check]]);
  assert.deepEqual(its.rows("select waits_for, author_bot from card_wait_change order by id"), [[3, null], [2, maple]]);
  its.ask(toDone, 2);
  assert.equal(its.sentTo(maple).length, 1, "the other one is missing");
  its.ask(toDone, 3);
  assert.equal(its.sentTo(maple).length, 2);
});

test("a card that the user fixed in Doing stays fixed when it goes on", async (context) => {
  const its = await world(context);
  await its.waits();
  its.ask({ kind: "fix", isFixed: true });
  its.ask(toDone, 2);
  assert.deepEqual([its.read(1).isFixed, its.place(), its.sentTo(maple).length], [true, "doing", 2]);
});

test("a wait for a card that is already in the list adds no line", async (context) => {
  const its = await world(context);
  assert.equal(its.team().waits.change(key(1), 2, () => ({ kind: "add" }), 1), "changed");
  await its.waits();
  assert.deepEqual([its.list(), its.rows("select count(*) from card_wait_change").flat(), its.runs().length], [[2], [1], 2]);
});

test("the command refuses at once a card that this one can't wait for", async (context) => {
  const its = await world(context, { others: 23 });
  const kind = (waitsFor: number, result: "waiting" | "done" = "waiting") => its.give(result, "x", { waitsFor }).kind;
  its.ask(toDone, 2);
  assert.equal(its.team().waits.change(key(3), 1, () => ({ kind: "add" }), 1), "changed");
  its.ask({ kind: "remove" }, 4);
  assert.deepEqual([kind(5, "done"), kind(1), kind(99), kind(4), kind(2), kind(3)], ["cardOnlyWithWaiting", "waitsForItself", "waitedNotFound", "waitedNotFound", "waitedIsDone", "waitsInCircle"]);
  Array.from({ length: 20 }, (_, index) => index + 5).forEach((number) => its.team().waits.change(key(1), number, () => ({ kind: "add" }), 1));
  its.board().create({ kind: "user" }, { project: 1, title: "Other", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null });
  assert.deepEqual([kind(25), kind(5)], ["waitsForTooMany", "saved"]);
  assert.deepEqual(its.rows("select waits_for from card_result"), [[5]]);
});

test("the words of the command reach the server, and its reasons come back", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const board = createBoard(team.board, () => 5);
  [1, 2].forEach(() => board.create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null }));
  writeIn(team.path, `insert into card_run (card, project, bot, card_version, started_ms) values (1, 1, 1, 1, 1); insert into message (project, author, text, created_ms, run, run_part) values (1, 'app', 'x', 1, 1, 'card');
    insert into delivery (message, project, bot) values ((select max(id) from message), 1, 1); insert into mark (text, delivery, kind, sending_ms) values ('sent', (select max(id) from delivery), 'message', 1)`);
  const give = (...words: readonly string[]) => runAs(team, "t1", ["card", "result", "ONE-1", "--run", "1", ...words]);
  assert.match((await give("waiting", "x", "--card", "ONE-1")).errors, /^A card can't wait for itself\. Nothing was saved\.\n$/);
  assert.match((await give("waiting", "x", "--card", "TWO-2")).errors, /isn't on the board of your project\. Nothing was saved/);
  assert.match((await give("done", "x", "--card", "ONE-2")).errors, /--card is only for waiting\./);
  assert.equal((await give("waiting", "x", "--card", "one-2")).code, 0);
  assert.deepEqual(rowsIn(team.path, "select text, waits_for from card_result"), [["x", 2]]);
});
