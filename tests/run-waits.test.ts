import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { InboxView } from "../contract/inbox.ts";
import type { CardWork } from "../contract/work.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { announced, createBoardPage } from "../server/core/team/board-page.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { createInboxLines } from "../server/core/team/inbox-lines.ts";
import { shownLines } from "../web/inbox/lines.ts";
import { waitedStateText } from "../web/board/wait-list.ts";
import { waitLineText, waitText } from "../web/board/wait-text.ts";
import { inboxOf } from "../web/projects/marks.ts";
import { reply, started } from "./card-world.ts";
import { passed, checking } from "./check-world.ts";
import { complete } from "./delivering-world.ts";

const user: Caller = { kind: "user" };
const key = (number: number) => ({ project: 1, number });
const move = (place: "backlog" | "todo" | "doing" | "done", before: number | null = null): CardRequest => ({ kind: "move", place, before });
const names = (bot: number) => ["", "maple", "biscuit"][bot] ?? "";

// Card 1 is with maple. The others are of biscuit, and only the test starts them.
async function waiting(context: TestContext, others = 2, base: typeof started = started) {
  const world = await base(context);
  const board = () => createBoard(world.team().board, () => world.clock.now);
  const waits = () => createCardWaits({ board: world.team().board, store: world.team().waits, onChange: () => undefined, now: () => world.clock.now });
  const page = () => {
    const { board: store, boardPage, works, store: team } = world.team();
    return createBoardPage({ team: "/t/bin/guild", store: announced(store, () => undefined), works, waits: waits(), viewOf: () => ({ kind: "known", total: 0, keys: [], works: [] }), onMessage: () => void (told.queue += 1), identityOf: world.identityOf, command: { path: "/bin", limitMilliseconds: 1 }, pageStore: boardPage, projects: team.projects, botsOf: team.bots, now: () => world.clock.now });
  };
  const told = { queue: 0 };
  const change = (number: number, request: CardRequest, caller = user) => board().change(caller, key(number), world.read(number).version, request).kind;
  const waitFor = (number: number, other: number) => assert.equal(waits().add(key(number), { version: world.read(number).version, card: other }).kind, "changed");
  const stopWaiting = (number: number, other: number) => assert.equal(waits().remove(key(number), { version: world.read(number).version, card: other }).kind, "changed");
  const confirm = (number: number) => assert.equal(waits().confirmDone(key(number), world.read(number).version).kind, "changed");
  Array.from({ length: others }, () => board().create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2, ideaOf: null }));
  const runs = () => world.rows("select card, state, reason, ended_by from card_run order by id").slice(1);
  const messages = () => world.rows("select card_run.card, delivery.bot from message join card_run on card_run.id = message.run join delivery on delivery.message = message.id where message.run_part = 'card' order by message.id").slice(1);
  const work = (number: number): CardWork | null => page().open(key(number))?.work ?? null;
  const line = (number: number) => page().list(1, 50)?.lines.find((one) => one.number === number)?.work ?? null;
  const inbox = () => createInboxLines({ store: world.team().inbox, waits: world.team().waits, user: null, isConnected: () => true, agents: () => [], now: () => world.clock.now })({ bots: [], queue: { bots: [] } }).lines.map(({ sinceMilliseconds: _since, ...shown }) => shown);
  const finishes = async () => {
    world.gives("done");
    await world.ends(reply("Ready"), complete);
  };
  return { ...world, told, change, waitFor, stopWaiting, confirm, waits, page, runs, messages, work, line, inbox, finishes };
}

async function restart({ stop, start }: Awaited<ReturnType<typeof waiting>>): Promise<void> {
  await stop();
  await start();
}

test("a card started with others missing stays in its column, without a message, and a result starts it once", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 1);
  world.change(2, move("todo"));
  world.startCard(2);
  assert.deepEqual([world.place(2), world.runs(), world.messages(), world.read(2).approval?.author.kind], ["todo", [[2, "open", null, null]], [], "user"]);
  assert.deepEqual([world.work(2)?.kind, world.work(2)?.delivery, world.line(2)], ["waitsForCards", null, { kind: "waitsForCards", missing: [1], toConfirm: [] }]);
  await world.finishes();
  assert.deepEqual([world.place(1), world.place(2), world.messages(), world.history(2).at(-1)], ["done", "doing", [[2, 2]], "The app moved it from To do to Doing"]);
  assert.equal(world.work(2)?.kind, "working");
  world.change(1, move("doing"));
  world.change(1, move("done"));
  assert.deepEqual(world.messages(), [[2, 2]]);
});

test("a Check that passes starts the card that waits, and one that fails doesn't", async (context) => {
  const world = await waiting(context, 1, checking);
  world.waitFor(2, 1);
  world.startCard(2);
  await world.finishes();
  assert.deepEqual(world.messages(), []);
  const checks = world as unknown as Awaited<ReturnType<typeof checking>>;
  checks.checks().look();
  checks.begins();
  await checks.last().end(passed);
  assert.deepEqual([world.place(1), world.place(2), world.messages()], ["done", "doing", [[2, 2]]]);
});

test("the card that waits receives the text of Start, and says that it changed after that", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  const changedAfterStart = () => {
    const work = world.work(2);
    return work?.kind === "waitsForCards" && work.changedAfterStart;
  };
  world.change(2, { kind: "edit", priority: "high" });
  assert.equal(changedAfterStart(), false);
  world.change(2, { kind: "edit", details: "Something else" });
  assert.equal(changedAfterStart(), true);
  world.change(3, move("done"));
  const text = String(world.rows("select text from message order by id desc limit 1").flat()[0]);
  assert.ok(text.includes("ONE-2") && !text.includes("Something else"));
});

test("two cards that get to Done one after the other start the third once, and one that left Done doesn't count", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.waitFor(2, 4);
  world.startCard(2);
  world.change(3, move("done"));
  world.change(3, move("doing"));
  world.change(4, move("done"));
  assert.deepEqual([world.messages(), world.line(2)], [[], { kind: "waitsForCards", missing: [3], toConfirm: [] }]);
  world.change(3, move("done"));
  assert.deepEqual([world.messages(), world.place(2)], [[[2, 2]], "doing"]);
});

test("a bot that moves a card to Done starts nothing, and the confirmation of the user starts it once", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  assert.deepEqual(world.inbox(), []);
  world.change(3, move("done"), { kind: "bot", bot: 2 });
  const inbox = { lines: world.inbox().map((line) => ({ ...line, sinceMilliseconds: 1 })) as InboxView["lines"], areQuestionsKnown: true, botsWithNameOfUser: [] };
  const known = { team: { bots: world.team().store.bots(1), projects: world.team().store.projects() }, rooms: [], now: 1 } as unknown as Parameters<typeof shownLines>[1];
  assert.deepEqual(shownLines(inbox, known).map(({ bot, state, notes }) => [bot, state, notes]), [["biscuit", "Confirm that ONE-3 is done", ["ONE-2 starts when you confirm it."]]]);
  const card = { number: 2, title: "Example" };
  assert.deepEqual([world.messages(), world.line(2), world.inbox()], [[], { kind: "waitsForCards", missing: [], toConfirm: [3] }, [{ kind: "confirmDone", bot: 2, card, cards: [3] }]]);
  world.confirm(3);
  world.confirm(3);
  assert.deepEqual([world.messages(), world.inbox()], [[[2, 2]], []]);
});

test("a missing confirmation isn't in the Inbox while another card is missing too", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.waitFor(2, 4);
  world.startCard(2);
  world.change(3, move("done"), { kind: "bot", bot: 2 });
  assert.deepEqual([world.inbox(), world.line(2)], [[], { kind: "waitsForCards", missing: [4], toConfirm: [3] }]);
});

test("after Start the user changes the list, and the card starts when nothing is missing", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.startCard(2);
  world.waitFor(2, 4);
  world.stopWaiting(2, 3);
  assert.deepEqual(world.messages(), []);
  world.stopWaiting(2, 4);
  assert.deepEqual([world.messages(), world.place(2)], [[[2, 2]], "doing"]);
});

test("a removed card never lets the other go, and the user takes it out of the list", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.waitFor(2, 4);
  world.startCard(2);
  world.change(3, { kind: "remove" });
  world.change(4, move("done"));
  const removed = [{ number: 3, title: "Example" }];
  const work = world.work(2);
  assert.deepEqual([world.messages(), work?.kind === "waitedCardRemoved" && work.removed, world.line(2), world.inbox()], [[], removed, { kind: "waitedCardRemoved" }, [{ kind: "waitedCardRemoved", bot: 2, card: { number: 2, title: "Example" }, cards: [3] }]]);
  world.stopWaiting(2, 3);
  assert.deepEqual([world.messages(), world.inbox()], [[[2, 2]], []]);
});

test("another column cancels the wait and leaves the card there, and another place in the same column doesn't", async (context) => {
  const world = await waiting(context, 4);
  for (const [number, to] of [[2, "doing"], [3, "todo"]] as const) {
    world.waitFor(number, 5);
    world.startCard(number);
    assert.equal(world.change(number, move("backlog", number === 2 ? null : 5)), "changed");
    assert.equal(world.work(number)?.kind, "waitsForCards");
    assert.equal(world.change(number, move(to)), "changed");
    assert.deepEqual([world.place(number), world.work(number), world.history(number).at(-1)], [to, null, "You cancelled the run"]);
  }
  world.change(5, move("done"));
  assert.deepEqual(world.messages(), []);
});

test("the user cancels the wait, and the card keeps its place", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 4);
  world.change(2, { kind: "fix", isFixed: true });
  world.startCard(2);
  assert.deepEqual([world.read(2).isFixed, world.rows("select count(*) from card_change where card = 2 and field = 'fixed'").flat()], [true, [1]]);
  const run = world.work(2)?.run ?? 0;
  assert.equal(world.runs().length, 1);
  assert.equal(world.page().cancel(key(2), run).kind, "cancelled");
  assert.deepEqual([world.place(2), world.read(2).isFixed, world.work(2), world.team().board.cards(1, { place: "backlog" }).map(({ number }) => number)], ["backlog", true, null, [2, 3, 4]]);
  world.change(4, move("done"));
  assert.deepEqual(world.messages(), []);
});

test("a card that went and still waits in the queue can be cancelled, and goes back to its place of now", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 4);
  world.change(2, { kind: "fix", isFixed: true });
  world.startCard(2);
  world.change(2, move("backlog"));
  world.change(4, move("done"));
  assert.deepEqual([world.place(2), world.read(2).isFixed, world.rows("select author, value from card_change where card = 2 and field = 'fixed' order by id")], ["doing", false, [["user", "true"], ["app", "false"]]]);
  assert.equal(world.page().cancel(key(2), world.work(2)?.run ?? 0).kind, "cancelled");
  assert.deepEqual([world.read(2).isFixed, world.team().board.cards(1, { place: "backlog" }).map(({ number }) => number)], [true, [3, 2]]);
});

test("another bot or a lost approval ends the wait, and the card says why", async (context) => {
  const world = await waiting(context, 4);
  const start = (number: number) => {
    world.waitFor(number, 5);
    world.startCard(number);
  };
  start(2);
  assert.deepEqual([world.change(2, { kind: "assign", bot: 1 }, { kind: "bot", bot: 2 }), world.change(2, { kind: "assign", bot: 2 }), world.work(2)?.kind], ["runOpen", "unchanged", "waitsForCards"]);
  world.change(2, { kind: "assign", bot: 1 });
  start(3);
  world.change(3, { kind: "unapprove" });
  const reasons = [2, 3].map((number) => world.work(number)).map((work) => work?.kind === "waitEnded" && work.reason);
  assert.deepEqual([reasons, world.inbox()], [["botChanged", "approvalTaken"], []]);
  assert.deepEqual([world.history(2).at(-1), world.history(3).at(-1)], ["It no longer waits for biscuit, because you gave it to another bot", "It no longer waits, because you took back the approval"]);
  world.change(5, move("done"));
  assert.deepEqual(world.messages(), []);
});

test("a bot being removed can't receive the card: the Done of the other stays, and the Inbox says why", async (context) => {
  const world = await waiting(context, 3);
  [2, 3].forEach((number) => {
    world.waitFor(number, 4);
    world.startCard(number);
  });
  world.write("update bot set removing_ms = 1 where id = 2; update card_run set bot = 1 where card = 3");
  assert.equal(world.change(4, move("done")), "changed");
  const line = { kind: "waitEnded", bot: 2, card: { number: 2, title: "Example" }, reason: "botBeingRemoved", owner: { name: "biscuit", project: 1 } };
  assert.deepEqual([world.place(4), world.place(2), world.messages(), world.inbox()], ["done", "backlog", [[3, 1]], [line]]);
  world.change(2, { kind: "edit", title: "Other" });
  assert.deepEqual(world.inbox(), []);
});

test("an error in one card that waits undoes only that card", async (context) => {
  const world = await waiting(context, 3);
  [2, 3].forEach((number) => {
    world.waitFor(number, 4);
    world.startCard(number);
  });
  world.write("create trigger broken before insert on message when new.run = 2 begin select raise(abort, 'no'); end");
  assert.equal(world.change(4, move("done")), "changed");
  assert.deepEqual([world.place(4), world.place(2), world.place(3), world.messages(), world.runs()[0]], ["done", "backlog", "doing", [[3, 2]], [2, "interrupted", "the app couldn't start it when the other cards were done", "app"]]);
  assert.deepEqual(world.inbox().map((line) => line.kind === "waitEnded" && line.reason), ["notStarted"]);
});

test("a removed bot ends the wait, and the Inbox and the card say it", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  world.write("update delivery set state = 'cancelled', ended_ms = 1 where bot = 2 and ended_ms is null");
  assert.equal(world.team().store.removeBot(2, world.clock.now), "removed");
  const work = world.work(2);
  assert.deepEqual([work?.kind === "waitEnded" && work.reason, world.inbox().map(({ kind }) => kind)], ["botRemoved", ["waitEnded"]]);
  const lines = world.inbox().map((line) => ({ ...line, sinceMilliseconds: 1 })) as InboxView["lines"];
  const known = { team: { bots: world.team().store.bots(1), projects: world.team().store.projects() }, rooms: [], now: 1 } as unknown as Parameters<typeof shownLines>[1];
  const ofProject = (project: number) => inboxOf({ lines, areQuestionsKnown: true, botsWithNameOfUser: [] }, world.team().store.bots(1), project) ?? assert.fail();
  assert.deepEqual(ofProject(2).lines, []);
  const shown = shownLines(ofProject(1), known);
  assert.deepEqual(shown.map(({ bot, state, notes }) => [bot, state, notes]), [["biscuit", "ONE-2 didn't start", ["biscuit was removed while this card waited. Start it again when it is ready."]]]);
});

test("a restored copy never starts a card that waited in it", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  world.write("update team set is_copy = 1");
  await restart(world);
  assert.deepEqual([world.work(2)?.kind, world.inbox()], ["cancelledByCopy", []]);
  world.change(3, move("done"));
  assert.deepEqual(world.messages(), []);
});

test("a wait lives through a restart, and the card starts once after it", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  await restart(world);
  world.change(3, move("done"));
  await restart(world);
  assert.deepEqual([world.messages(), world.place(2)], [[[2, 2]], "doing"]);
});

test("20 cards that wait for the same one start in the order of the column", async (context) => {
  const world = await waiting(context, 21);
  const numbers = Array.from({ length: 20 }, (_, index) => index + 2);
  numbers.forEach((number) => {
    world.waitFor(number, 22);
    world.startCard(number);
  });
  world.change(21, move("backlog", 2));
  world.change(22, move("done"));
  const order = [21, ...numbers.slice(0, -1)];
  assert.deepEqual([world.messages().map((row) => Object.values(row as object)[0]), world.team().board.cards(1, { place: "doing" }).map(({ number }) => number)], [order, [1, ...order]]);
});

test("the open card says what starts after each click, and how many wait for it", async (context) => {
  const world = await waiting(context, 4);
  world.waitFor(2, 4);
  world.waitFor(3, 4);
  world.waitFor(3, 5);
  const open = (number: number) => {
    const card = world.page().open(key(number));
    return [card?.waitsFor.map((one) => [one.number, one.startsIfRemoved, one.state === "toConfirm" && one.startsIfConfirmed]), card?.startedWaitingForIt];
  };
  world.change(4, move("done"), { kind: "bot", bot: 2 });
  assert.deepEqual([open(2), open(4)], [[[[4, false, []]], 0], [[], 0]]);
  world.startCard(2);
  world.startCard(3);
  assert.deepEqual([open(2), open(3), open(4)], [[[[4, true, [2]]], 0], [[[4, false, [2]], [5, false, false]], 0], [[], 2]]);
  world.change(5, move("done"));
  assert.deepEqual(open(3), [[[4, true, [2, 3]], [5, false, false]], 0]);
});

test("a bot can't give a result for a card that it didn't receive, and has no message of it", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  world.write("insert into session (bot, opened_ms) select 2, 1 where not exists (select 1 from session where bot = 2 and ended_ms is null)");
  assert.notEqual(world.give("done", "x", { run: 2, card: 2, bot: 2 }).kind, "saved");
  assert.deepEqual([world.rows("select count(*) from message where run = 2").flat(), world.team().board.silentRuns().length], [[0], 0]);
});

test("the queue is told after a card gets to Done on the page", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.startCard(2);
  world.told.queue = 0;
  world.page().change(key(3), world.read(3).version, move("done"));
  assert.equal(world.told.queue, 1);
});

test("the column and the card say what is missing, in words", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.waitFor(2, 4);
  world.startCard(2);
  const shown = () => {
    const card = world.page().open(key(2));
    const text = card && waitText(card, "ONE");
    return [waitLineText(world.line(2), "ONE", 1)?.text, text?.title, ...(text?.notes ?? []), ...(card?.waitsFor ?? []).map((one) => waitedStateText(one, names))];
  };
  const receives = "biscuit receives this card when all of them are done.";
  const changed = "The card changed after Start, and biscuit will receive the text of Start. To send the new one, cancel and start again.";
  assert.deepEqual(shown(), ["Waits for 2 cards", "Waits for 2 cards", receives, "Backlog", "Backlog"]);
  world.change(3, move("done"));
  world.change(2, { kind: "edit", details: "new" });
  assert.deepEqual(shown(), ["Waits for ONE-4", "Waits for ONE-4", "biscuit receives this card when it is done.", changed, "Done", "Backlog"]);
  world.change(4, move("done"), { kind: "bot", bot: 2 });
  assert.deepEqual(shown(), ["Confirm that ONE-4 is done", "Waits for ONE-4", "biscuit receives this card when it is done. A card that a bot moved to Done waits for your confirmation.", changed, "Done", "biscuit moved it to Done"]);
  world.change(4, { kind: "remove" });
  assert.deepEqual(shown(), ["Needs you", "This card needs you", "ONE-4 was removed before it was done.", changed, "Done", "Removed"]);
  world.change(2, { kind: "assign", bot: 1 });
  assert.deepEqual([shown()[0], shown()[2]], ["Didn't start", "The card was given to another bot while it waited, so biscuit doesn't receive it. Start it again when it is ready."]);
});

test("a card that goes back to Done after a cancelled start is as done as it was before", async (context) => {
  const world = await waiting(context, 3);
  world.waitFor(2, 3);
  world.startCard(2);
  world.change(3, move("done"), { kind: "bot", bot: 2 });
  const startAndCancel = () => {
    world.startCard(3);
    assert.equal(world.place(3), "doing");
    assert.equal(world.page().cancel(key(3), world.work(3)?.run ?? 0).kind, "cancelled");
  };
  startAndCancel();
  startAndCancel();
  assert.deepEqual([world.place(3), world.rows("select id from message where run = 2"), world.line(2)], ["done", [], { kind: "waitsForCards", missing: [], toConfirm: [3] }]);
  world.confirm(3);
  assert.equal(world.place(2), "doing");
  world.waitFor(4, 3);
  world.startCard(3);
  world.startCard(4);
  assert.equal(world.place(4), "backlog");
  world.page().cancel(key(3), world.work(3)?.run ?? 0);
  assert.equal(world.place(4), "doing");
});

test("a card in Done that was started again and waits isn't done, until the user ends that", async (context) => {
  const world = await waiting(context, 4);
  world.change(3, move("done"));
  world.waitFor(3, 4);
  world.waitFor(2, 3);
  world.waitFor(2, 4);
  world.startCard(2);
  world.startCard(3);
  const again = world.page().open(key(2))?.waitsFor[0] ?? assert.fail();
  assert.deepEqual([world.place(3), world.line(2), waitedStateText(again, names)], ["done", { kind: "waitsForCards", missing: [3, 4], toConfirm: [] }, "In Done, but started again"]);
  world.change(4, move("done"));
  assert.deepEqual([world.messages(), world.place(3), world.place(2)], [[[3, 2]], "doing", "backlog"]);
  world.change(3, move("done"));
  assert.equal(world.place(2), "doing");
});

test("a cancelled second start of a card in Done lets go the one that waited for it", async (context) => {
  const world = await waiting(context, 4);
  world.change(3, move("done"));
  world.waitFor(3, 4);
  world.waitFor(2, 3);
  world.startCard(3);
  world.startCard(2);
  assert.equal(world.place(2), "backlog");
  world.page().cancel(key(3), world.work(3)?.run ?? 0);
  assert.deepEqual([world.place(3), world.messages()], ["done", [[2, 2]]]);
});

test("a card in Done that the user gives to another bot after a second start is done again", async (context) => {
  const world = await waiting(context, 4);
  world.change(3, move("done"));
  world.waitFor(3, 4);
  world.waitFor(2, 3);
  world.startCard(3);
  world.startCard(2);
  world.change(3, { kind: "assign", bot: 1 });
  assert.deepEqual([world.place(3), world.place(2)], ["done", "doing"]);
});

test("a second start that the app ended still isn't done, and a new move of the user to Done is", async (context) => {
  const world = await waiting(context, 4);
  world.change(3, move("done"));
  world.waitFor(3, 4);
  world.waitFor(2, 3);
  world.startCard(3);
  world.startCard(2);
  world.write("create trigger broken before insert on message when new.run = 2 begin select raise(abort, 'no'); end");
  world.change(4, move("done"));
  world.change(3, { kind: "edit", priority: "high" });
  assert.deepEqual([world.work(3)?.kind, world.place(2)], ["waitEnded", "backlog"]);
  world.change(3, move("doing"));
  world.change(3, move("done"));
  assert.equal(world.place(2), "doing");
});

test("a cancelled wait leaves a card free that the user freed after Start", async (context) => {
  const world = await waiting(context);
  world.waitFor(2, 3);
  world.change(2, { kind: "fix", isFixed: true });
  world.startCard(2);
  world.change(2, { kind: "fix", isFixed: false });
  world.page().cancel(key(2), world.work(2)?.run ?? 0);
  assert.equal(world.read(2).isFixed, false);
});
