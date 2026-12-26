import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { BoardListAnswer, CardAnswer } from "../contract/board.ts";
import type { CardWork } from "../contract/work.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { announced, createBoardPage } from "../server/core/team/board-page.ts";
import { createResults } from "../server/core/team/run-results.ts";
import { isInTurn } from "../server/core/team/seen.ts";
import { boardRoutes } from "../server/http/board.ts";
import { findRoutes } from "../server/http/routes.ts";
import { openCardsOf } from "../web/team/open-cards.ts";
import { began, started, toTodo } from "./card-world.ts";
import { complete, interrupted } from "./delivering-world.ts";

const identifier = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
type Answered = Partial<ErrorAnswer & CardAnswer & BoardListAnswer>;

// Card 1 of maple is started and in its turn. The routes are the ones of the server.
async function served(context: TestContext, options: Parameters<typeof started>[2] & { readonly cards?: number } = {}) {
  const world = await started(context, options.cards ?? 1, options);
  const told = { page: 0, queue: 0 };
  const folder = { hasChanged: false };
  const turns = new Set<number>();
  const { board, boardPage, works, waits, store } = world.team();
  const announcing = announced(board, () => void (told.page += 1));
  const viewOf = (bot: number) => {
    const names = world.works.running.get(bot) ?? [];
    return { kind: "known", total: names.length, keys: names, works: names.map((name) => ({ kind: "command" as const, name, startedAtMilliseconds: world.works.startedAtMilliseconds })) } as const;
  };
  const page = createBoardPage({ team: "/t/bin/guild", store: announcing, works, waits: createCardWaits({ board, store: waits, onChange: () => undefined, now: () => world.clock.now }), viewOf, isInTurn: (bot) => turns.has(bot), onMessage: () => void (told.queue += 1), identityOf: (path) => (folder.hasChanged ? "1 /other" : world.identityOf(path)), command: { path: "/bin", limitMilliseconds: 600_000 }, pageStore: boardPage, projects: store.projects, botsOf: store.bots, now: () => world.clock.now });
  const routes = boardRoutes(page);
  const send = async (method: "GET" | "POST", path: string, body: unknown = undefined) => {
    const [found] = findRoutes(routes.filter((route) => route.method === method), `/api/board/${path}`);
    const { status, body: answer } = await (found ?? assert.fail(path)).route.answer({ parameters: found?.parameters ?? {}, query: new URLSearchParams(), body } as never);
    return { status, answer: (answer ?? {}) as Answered };
  };
  const post = async (path: string, body: object, number = 1) => {
    const { status, answer } = await send("POST", `1/cards/${number}/${path}`, body);
    return `${status}${answer.error ? ` ${answer.error.code}` : ""}`;
  };
  const open = async (number = 1) => (await send("GET", `1/cards/${number}`)).answer;
  const work = async (number = 1): Promise<CardWork | null> => (await open(number)).work ?? null;
  const line = async (number = 1) => (await send("GET", "1")).answer.lines?.find((one) => one.number === number)?.work;
  const list = async () => ({ kind: "done", answer: (await send("GET", "1")).answer as BoardListAnswer }) as const;
  const toStart = async (number = 1) => {
    const { card, history } = await open(number);
    const { source, id } = history?.at(-1) ?? assert.fail();
    return { request: crypto.randomUUID(), version: card?.version ?? 0, lastLine: { source, id }, check: world.team().board.check({ project: 1, number })?.id ?? null, missing: null };
  };
  return { ...world, told, turns, folder, page, post, open, work, line, list, toStart };
}

const kindOf = (work: { readonly kind: string } | null | undefined) => work?.kind ?? null;

test("the user starts a card, cancels it while it waits, starts it again, and a repeated request starts nothing", async (context) => {
  const world = await served(context);
  world.ask({ kind: "move", place: "done", before: null });
  world.write("update delivery set state = 'cancelled', ended_ms = 1; update card_run set state = 'cancelled', reason = 'cancelled by the user', ended_by = 'user', ended_ms = 1, after_change = 1, step = 1");
  assert.equal(await world.work(), null, "a run that the user cancelled isn't shown");
  world.write("update card_run set reason = 'started again by the user'");
  assert.equal(await world.work(), null, "nor one that the user started again");
  const first = await world.toStart();
  assert.deepEqual([await world.post("start", first), await world.post("start", first)], ["200", "200"]);
  assert.deepEqual([world.rows("select count(*) from card_run").flat(), world.told.queue], [[2], 2]);
  const work = await world.work();
  assert.deepEqual([work, await world.line(), (await world.open()).nowMilliseconds], [{ run: 2, bot: { id: 1, name: "maple", isRemoved: false }, kind: "waitsForBot", delivery: 2, canCancel: true }, { kind: "waitsForBot" }, world.clock.now]);
  assert.equal(await world.post("start", await world.toStart()), "409 run_waiting");
  assert.deepEqual([await world.post("cancel", { run: 9 }), await world.post("cancel", { run: 2 }), await world.post("cancel", { run: 2 })], ["404 run_not_found", "200", "200"]);
  assert.deepEqual([(await world.open()).card?.place, await world.work()], ["done", null]);
  assert.equal(await world.post("start", { ...(await world.toStart()), missing: "Also the footer" }), "200");
  assert.deepEqual([(await world.open()).card?.place, (await world.open()).history?.some(({ value }) => value === "Also the footer")], ["doing", true]);
});

test("a start that isn't of the card on the screen, or has no bot, is refused with its own code", async (context) => {
  const world = await served(context, { cards: 2 });
  world.gives("done");
  await world.ends(complete);
  const good = await world.toStart();
  assert.equal(await world.post("start", { ...good, version: 1 }), "409 stale");
  assert.equal(await world.post("start", { ...good, lastLine: { ...good.lastLine, id: 1 } }), "409 stale");
  assert.equal(await world.post("start", { ...good, missing: " " }), "400 text_refused");
  world.saveCheck("true");
  assert.equal(await world.post("start", { ...(await world.toStart()), check: null }), "409 check_changed");
  world.folder.hasChanged = true;
  assert.equal(await world.post("start", await world.toStart()), "409 check_not_confirmed");
  world.saveCheck(null);
  assert.equal(await world.post("start", good, 9), "404 card_not_found");
  world.ask({ kind: "assign", bot: null });
  assert.equal(await world.post("start", await world.toStart()), "409 no_bot");
});

test("a body with another form, or an identifier that the database wouldn't take, is a 400 and changes nothing", async (context) => {
  const world = await served(context);
  const start = await world.toStart();
  const wrongIdentifiers = [undefined, "", "x".repeat(36), identifier(1).slice(1), `${identifier(1)}0`, 1];
  for (const request of wrongIdentifiers) {
    assert.equal(await world.post("start", { ...start, request }), "400 invalid_body");
    assert.equal(await world.post("answer", { request, run: 1, question: 1, text: "x" }), "400 invalid_body");
  }
  for (const wrong of [{ version: 0 }, { lastLine: null }, { lastLine: { source: "x", id: 1 } }, { lastLine: { source: "change", id: "1" } }, { missing: undefined }, { check: undefined }, { check: 0 }]) assert.equal(await world.post("start", { ...start, ...wrong }), "400 invalid_body");
  for (const wrong of [{ run: "1" }, { question: null }, { text: 1 }]) assert.equal(await world.post("answer", { request: identifier(1), run: 1, question: 1, text: "x", ...wrong }), "400 invalid_body");
  assert.equal(await world.post("cancel", {}), "400 invalid_body");
  assert.equal(world.told.queue, 0);
});

test("the page sees each moment of the work, and the revision changes with each one", async (context) => {
  const world = await served(context, { reminds: true });
  const revisions = [world.page.revision()];
  const next = async () => {
    revisions.push(world.page.revision());
    return world.work();
  };
  const since = world.rows("select arrived_ms from mark").flat()[0];
  assert.deepEqual([kindOf(await world.work()), await world.line()], ["working", { kind: "working", sinceMilliseconds: since }]);
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["build", "tests"]);
  await world.ends(complete);
  const ended = Number(world.rows("select ended_ms from delivery").flat()[0]);
  assert.equal(kindOf(await next()), "inBackground");
  world.works.running.set(1, ["tests"]);
  const inBackground = await next();
  assert.deepEqual(inBackground?.kind === "inBackground" && [inBackground.works, inBackground.untilMilliseconds], [[{ kind: "command", name: "tests", startedAtMilliseconds: world.works.startedAtMilliseconds }], ended + 3_600_000]);
  assert.deepEqual(await world.line(), { kind: "inBackground", oldestWork: "tests" });
  world.works.running.delete(1);
  assert.equal(kindOf(await next()), "working");
  world.typed.add(world.terminalOf(1));
  await world.advance(26_000);
  assert.deepEqual([kindOf(await next()), (await world.work())?.run, (await world.work())?.delivery], ["reminderWaits", 1, 2]);
  world.typed.delete(world.terminalOf(1));
  await world.look(1);
  world.receives(1);
  await world.look(1);
  const working = await next();
  assert.equal(working?.kind === "working" && working.sinceMilliseconds, since, "the time counts from the message of the user");
  await world.ends(complete);
  await world.advance(26_000);
  const asks = await next();
  assert.deepEqual(asks?.kind === "needsUser" && [asks.text, asks.hasNewerResult, asks.sinceMilliseconds], [null, false, world.rows("select asked_ms from card_run").flat()[0]]);
  assert.equal(await world.post("answer", { request: identifier(2), run: 1, question: asks?.kind === "needsUser" ? asks.question : 0, text: "Go on" }), "200");
  assert.deepEqual([kindOf(await next()), (await world.work())?.delivery, world.told.queue], ["answerWaits", 3, 1]);
  assert.ok(revisions.every((revision, index) => revision !== revisions[index - 1]), revisions.join("\n"));
});

test("while a newer result waits, the page is told, the answer is refused, and both end if the result is dropped", async (context) => {
  const world = await served(context);
  world.gives("needs user", "Which one?");
  await world.ends(complete);
  const { board } = world.team();
  const question = async () => {
    const work = await world.work();
    return work?.kind === "needsUser" ? work : assert.fail();
  };
  const first = await question();
  assert.deepEqual([first.text, first.hasNewerResult], ["Which one?", false]);
  world.goesOn(began);
  const before = { told: world.told.page, revision: world.page.revision() };
  const results = createResults({ team: "/t/bin/guild", store: announced(board, () => void (world.told.page += 1)), hasReceipts: () => true, newReceipt: () => "9".repeat(32), now: () => world.clock.now });
  assert.equal(results.give(1, { card: 1, run: 1, kind: "done", text: "x" }).kind, "saved");
  assert.deepEqual([world.told.page, world.page.revision() === before.revision, (await question()).hasNewerResult], [before.told + 1, false, true]);
  const answer = { request: identifier(3), run: 1, question: first.question, text: "The first" };
  assert.equal(await world.post("answer", answer), "409 result_waits");
  const waiting = world.page.revision();
  world.tell(1, { kind: "receipt", receipt: "9".repeat(32) });
  await world.ends(interrupted);
  assert.deepEqual([(await question()).hasNewerResult, world.page.revision() === waiting, await world.post("answer", answer), await world.post("answer", { ...answer, request: identifier(4) })], [false, false, "200", "409 question_closed"]);
});

const giving = (kind: "done" | "not finished" | "waiting") => async (world: Awaited<ReturnType<typeof served>>) => {
  world.gives(kind, "All of it");
  await world.ends(complete);
};

test("each end of a run has its own state, also after the bot was removed", async (context) => {
  const ended = async (change: (world: Awaited<ReturnType<typeof served>>) => unknown) => {
    const world = await served(context);
    await change(world);
    const work = await world.work();
    const { run: _run, bot: _bot, delivery, endedAtMilliseconds, ...state } = (work ?? assert.fail()) as CardWork & { readonly endedAtMilliseconds: number };
    assert.deepEqual([endedAtMilliseconds > 0, delivery], [true, world.rows("select max(id) from delivery").flat()[0]]);
    return { state, line: await world.line() };
  };
  assert.deepEqual(await ended(giving("done")), { state: { kind: "done", result: "All of it" }, line: { kind: "done", result: "All of it" } });
  assert.deepEqual(await ended(giving("not finished")), { state: { kind: "notFinished", result: "All of it" }, line: { kind: "notFinished" } });
  const waits = await ended(giving("waiting"));
  assert.deepEqual([waits.state, waits.line?.kind === "waiting" && [waits.line.result, waits.line.sinceMilliseconds > 0]], [{ kind: "waiting", result: "All of it" }, ["All of it", true]]);
  assert.equal((await ended((world) => world.ends(interrupted))).state.kind, "interrupted");
  assert.deepEqual((await ended((world) => world.write("update card_run set state = 'failed', reason = 'why', ended_by = 'app', ended_ms = 1, after_change = 1, step = 1"))).state, { kind: "failed", reason: "why" });
  assert.deepEqual((await ended((world) => world.write("update card_run set state = 'cancelled', reason = 'restored from a copy', ended_by = 'app', ended_ms = 1, after_change = 1, step = 1"))).state, { kind: "cancelledByCopy" });
  assert.deepEqual((await ended((world) => world.team().store.removeBot(1, 5))).state, { kind: "interrupted", reason: "bot removed", wasBotRemoved: true });
  const closed = await ended(async (world) => {
    world.gives("needs user", "Which one?");
    await world.ends(complete);
    world.ask(toTodo);
  });
  assert.deepEqual(closed.state, { kind: "closedByMove", text: "Which one?" });
});

test("a message in doubt says which one it is", async (context) => {
  const world = await served(context);
  world.write("update delivery set state = 'unconfirmed'");
  assert.deepEqual(await world.work(), { run: 1, bot: { id: 1, name: "maple", isRemoved: false }, kind: "notConfirmed", delivery: 1, message: "card" });
});

test("the question that removes a bot lists the cards with open work, at most five", async (context) => {
  const world = await served(context, { cards: 2 });
  const cards = (id: number, list: Parameters<typeof openCardsOf>[0] = world.list) => openCardsOf(list, { id, project: 1 }, "ONE");
  const { lines } = (await world.list()).answer;
  const named = lines.map(({ number, title }) => ({ key: `ONE-${number}`, title }));
  assert.deepEqual(await cards(1), { kind: "list", sentence: "The work on these cards stops:", first: named, more: 0 });
  assert.equal(await cards(2), null);
  const [line] = lines;
  const many = await cards(1, async () => ({ kind: "done", answer: { ...(await world.list()).answer, lines: Array.from({ length: 9 }, (_, index) => ({ ...(line ?? assert.fail()), number: index + 1 })) } }));
  assert.deepEqual(many?.kind === "list" && [many.first.map(({ key }) => key), many.more], [["ONE-1", "ONE-2", "ONE-3", "ONE-4", "ONE-5"], 4]);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual(await cards(1), { kind: "list", sentence: "The work on this card stops:", first: named.filter(({ key }) => key === "ONE-2"), more: 0 });
  assert.deepEqual(await cards(1, async () => ({ kind: "noAnswer" })), { kind: "notKnown" });
});

const minute = 60_000;

// Its turn ended without a result, and it set a reminder in that turn.
async function reminded(context: TestContext, minutes = 90) {
  const world = await served(context);
  const remind = (after: number, text = `after ${after}`, session = 1) => {
    const added = world.team().ownReminders.add({ session, text, afterMilliseconds: after * minute, most: 3 }, world.clock.now);
    return added.kind === "added" ? added.reminder : assert.fail(added.kind);
  };
  const { id, dueAtMilliseconds } = remind(minutes);
  const before = world.page.revision();
  await world.ends(complete);
  const both = async () => [await world.work(), await world.line()].map((work) => (work && "comesBackAtMilliseconds" in work ? work.comesBackAtMilliseconds : null));
  const says = async (hour: number | null, why: string) => assert.deepEqual(await both(), [hour, hour], why);
  return { ...world, remind, id, dueAtMilliseconds, says, before };
}

test("a run that a reminder of its bot holds says when the bot comes back, in the card and in its line", async (context) => {
  const world = await reminded(context);
  await world.says(world.dueAtMilliseconds, "the turn ended");
  assert.deepEqual([kindOf(await world.work()), kindOf(await world.line())], ["working", "working"]);
  assert.notEqual(world.page.revision(), world.before);

  const marks = [world.page.revision()];
  const first = world.remind(30);
  await world.says(first.dueAtMilliseconds, "the first one of two");
  marks.push(world.page.revision());
  assert.equal(world.team().ownReminders.cancel(1, first.id, world.clock.now), "cancelled");
  await world.says(world.dueAtMilliseconds, "the other one still waits");
  marks.push(world.page.revision());
  assert.equal(world.team().ownReminders.cancel(1, world.id, world.clock.now), "cancelled");
  await world.says(null, "both were cancelled");
  marks.push(world.page.revision());
  assert.deepEqual(marks.map((mark, index) => mark !== marks[index - 1]), [true, true, true, true]);
});

test("a reminder of another bot, or one set before the last message of the run, doesn't say when the bot comes back", async (context) => {
  const world = await reminded(context);
  world.write("update own_reminder set set_ms = (select min(sending_ms) - 1 from mark)");
  await world.says(null, "set before the card");
  world.write("update own_reminder set set_ms = set_ms + 1");
  await world.says(world.dueAtMilliseconds, "set at the moment of the card");
  world.write("update own_reminder set bot = 2");
  await world.says(null, "of another bot");
});

test("the hour is gone when it comes, and while the message of the reminder waits in the queue", async (context) => {
  const world = await reminded(context, 15);
  const later = world.remind(60);
  world.team().queue.pause(world.clock.now);
  world.clock.now = world.dueAtMilliseconds;
  await world.says(null, "the hour came, and nothing was sent yet");
  assert.equal(world.team().ownReminders.sendDue(({ text }) => text, world.clock.now), 1);
  await world.says(null, "the bot comes back before the next reminder");
  world.write(`update delivery set state = 'cancelled', ended_ms = ${world.clock.now} where state = 'waiting'`);
  await world.says(later.dueAtMilliseconds, "the message was cancelled");
});

test("nothing says when the bot comes back during a turn, a question to the user or after the end of the run", async (context) => {
  const world = await reminded(context);
  const mark = world.page.revision();
  world.turns.add(1);
  await world.says(null, "a turn that the user began in the terminal");
  assert.notEqual(world.page.revision(), mark);
  world.turns.clear();

  world.fromUser("How is it going?", 1);
  await world.look(1);
  await world.says(null, "a message is being sent");
  world.receives(1);
  await world.look(1);
  await world.says(null, "the bot answers another message");
  await world.ends(complete);
  await world.says(world.dueAtMilliseconds, "that turn ended");

  world.write("update bot set removing_ms = 1 where id = 1");
  await world.says(null, "a bot that is being removed gets no reminder");
  world.write("update bot set removing_ms = null where id = 1; update card_run set state = 'needs user', asked_ms = 1");
  await world.says(null, "the run asks the user");
  world.write(`update card_run set state = 'done', asked_ms = null, result_text = 'x', ended_by = 'bot', ended_ms = ${world.clock.now}, after_change = 1, step = 1`);
  await world.says(null, "the run ended");
});

test("a run whose bot left work in the background also says when the bot comes back", async (context) => {
  const world = await reminded(context);
  world.works.running.set(1, ["npm test"]);
  world.works.startedAtMilliseconds = world.clock.now;
  assert.deepEqual(await world.line(), { kind: "inBackground", oldestWork: "npm test", comesBackAtMilliseconds: world.dueAtMilliseconds });
  await world.says(world.dueAtMilliseconds, "in the card too");
});

test("a bot is in a turn while its terminal works or asks, and not when only its work in the background goes on", async (context) => {
  const world = await started(context);
  const isBusy = () => isInTurn({ isAtRest: (bot) => world.resting.cached.has(bot) }, world.team().sessions.bot(1) ?? assert.fail(), world.terminals.live());
  const states = (["working", "blocked", "done", "idle"] as const).map((state) => {
    world.status(1, state);
    return isBusy();
  });
  assert.deepEqual(states, [true, true, false, false]);
  world.status(1, "working");
  world.resting.cached.add(1);
  assert.equal(isBusy(), false, "at rest");
  world.terminals.finish(world.terminalOf(1), { reason: "exited", exitCode: 0 });
  assert.equal(isBusy(), false, "without a terminal");
});
