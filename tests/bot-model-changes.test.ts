import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import type { QuestionAnswer } from "../server/core/ports/models.ts";
import { actionOf, textOf } from "../server/command/words.ts";
import { modelActionOf as sentActionOf } from "../server/http/model-command.ts";
import { createModelCommand } from "../server/core/team/model-command.ts";
import { botModelChangerRoutes } from "../server/http/bot-starts.ts";
import type { Answer } from "../server/http/routes.ts";
import { biscuit, maple, place as permissionPlace } from "./bot-start-world.ts";
import { asOptions, claimIn, haiku, nothing, optionsIn, opus, running, sonnet, working } from "./model-world.ts";
import { rowsIn } from "./team-folders.ts";

const hour = 3_600_000;
const day = 24 * hour;
const reason = "It only reads short files";
const [ant, bay, cedar] = [1, 2, 3];

// "ant" is changed. "bay" has the permission, and "cedar" gets it when a test needs a second author.
async function changing(context: TestContext) {
  const place = await working(context);
  place.write("insert into bot (project, name, agent, folder, created_ms) values (1, 'cedar', 'claude', '/cedar', 1); insert into session (id, bot, opened_ms) values (102, 2, 1), (103, 3, 1); update bot set is_on = 1");
  assert.equal(place.team().board.setModelChanger(bay, true, 1), "changed");
  const byBot = (to = sonnet, { session = 102, name = "ant", replacesUser = false } = {}) => place.current().changeAsBot({ session, name, to, reason, replacesUser });
  const done = async () => {
    await place.pass(2000);
    await place.ready();
  };
  const states = () => place.rows("select author, state from model_change order by id");
  const command = createModelCommand({ models: { changeAsBot: (asked) => place.current().changeAsBot(asked), modelsFor: (session, name) => place.current().modelsFor(session, name), readOptionsFor: (session, name) => place.current().readOptionsFor(session, name) }, team: "/t/bin/guild" });
  const show = async (name = "ant", session = 102) => {
    const answer = await command(session, { kind: "showModels", bot: name });
    return answer?.kind === "models" ? answer.text : assert.fail(JSON.stringify(answer));
  };
  return { ...place, byBot, done, states, command, show };
}

type Place = Awaited<ReturnType<typeof changing>>;

test("a change of a bot goes by the path of the button, and the state says who made it and why, also after a restart", async (context) => {
  const place = await changing(context);
  assert.deepEqual(place.byBot(), { kind: "saved", isOn: true });
  await place.done();
  assert.deepEqual([place.asked, optionsIn(place.terminals.opened.at(-1)?.command)], [[sonnet], asOptions(sonnet)]);
  await place.restart();
  const { change, before, heldUntilMilliseconds } = place.view();
  assert.deepEqual([change?.kind, change?.from, change?.by, before, heldUntilMilliseconds], ["done", opus, { bot: bay, name: "bay", reason, replacesUser: false }, { ...opus, change: 1 }, null]);
});

test("each refusal changes nothing", async (context) => {
  const { byBot, write, team, rows, ...place } = await changing(context);
  const { store, board } = team();
  store.createProject({ name: "two", cardPrefix: "TWO" });
  // What each case needs, and what puts the team back as it was.
  const saved: readonly [string, string, string, Parameters<typeof byBot>?][] = [
    ["callerNotFound", "update session set ended_ms = 1 where id = 102", "update session set ended_ms = null where id = 102"],
    ["callerNotFound", "update bot set is_on = 0 where id = 2", "update bot set is_on = 1 where id = 2"],
    ["callerNotFound", "update bot set removing_ms = 1 where id = 2", "update bot set removing_ms = null where id = 2"],
    ["notFound", "update bot set project = 2 where id = 1", "update bot set project = 1 where id = 1"],
    ["beingRemoved", "update bot set removing_ms = 1 where id = 1", "update bot set removing_ms = null where id = 1"],
    ["botArchived", "update bot set is_on = 0, archived_ms = 1 where id = 1", "update bot set archived_ms = null, is_on = 1 where id = 1"],
    ["notSupported", "update bot set agent = 'droid' where id = 1", "update bot set agent = 'claude' where id = 1"],
  ];
  for (const [kind, before, after] of saved) {
    write(before);
    assert.deepEqual(byBot(), { kind }, before);
    write(after);
  }
  const others: readonly [string, Parameters<typeof byBot>][] = [
    ["mayNotChange", [sonnet, { session: 103 }]],
    ["itself", [sonnet, { name: "bay" }]],
    ["notFound", [sonnet, { name: "walnut" }]],
    ["optionNotFound", [{ model: "claude-other", effort: "low" }]],
    ["optionNotFound", [{ ...sonnet, effort: "huge" }]],
    ["alreadyUses", [opus]],
  ];
  for (const [kind, given] of others) assert.equal(byBot(...given).kind, kind);
  board.setManager(cedar, true, 2);
  board.setOperator(cedar, true, 2);
  board.setOrganizer(cedar, true, 2);
  assert.equal(byBot(sonnet, { session: 103 }).kind, "mayNotChange");
  board.setModelChanger(bay, false, 2);
  assert.equal(byBot().kind, "mayNotChange");
  assert.deepEqual([rows("select count(*) from model_change"), place.view().change], [[[0]], null]);
});

test("a change of a bot waits for what the one of the user waits for, and always for the work in the background", async (context) => {
  const place = await changing(context);
  const cases: readonly [string, () => unknown, () => unknown][] = [
    ["turn", () => place.status("working"), () => place.status("idle")],
    ["question", () => place.status("blocked"), () => place.status("idle")],
    ["textInBox", () => void (place.box.hasTypedText = true), () => void (place.box.hasTypedText = false)],
    ["background", () => void (place.seen.background = running("a")), () => void (place.seen.background = nothing)],
    ["backgroundNotKnown", () => void (place.seen.background = { kind: "notKnown" }), () => void (place.seen.background = nothing)],
  ];
  for (const [index, [waitsFor, hold, free]] of cases.entries()) {
    const closed = place.terminals.closed.length;
    hold();
    assert.equal(place.byBot(index % 2 ? haiku : sonnet).kind, "saved");
    await place.pass(5000);
    const { change } = place.view();
    assert.deepEqual([change?.kind === "waiting" && change.waitsFor, place.asked.length, place.terminals.closed.length], [waitsFor, index, closed]);
    free();
    await place.done();
    assert.equal(place.view().change?.kind, "done", waitsFor);
    place.clock.now += hour;
  }
});

test("a message that waits isn't lost by a change of a bot, and no delivery starts in the middle", async (context) => {
  const place = await changing(context);
  const answer = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => answer.promise;
  place.byBot();
  await place.pass(1000);
  assert.equal(place.team().store.saveMessage({ session: 102, to: ["ant"], text: "hello" }, place.clock.now).kind, "saved");
  assert.equal(claimIn(place), null);
  answer.resolve({ kind: "accepted" });
  await place.done();
  assert.deepEqual([place.view().change?.kind, place.rows("select state from delivery")], ["done", [["waiting"]]]);
  assert.notEqual(claimIn(place), null);
});

test("the choice for a bot that is off waits for its start", async (context) => {
  const place = await changing(context);
  await place.current().turnOff(ant);
  assert.deepEqual(place.byBot(), { kind: "saved", isOn: false });
  await place.pass(5000);
  assert.deepEqual([place.asked, place.view().change?.kind], [[], "waiting"]);
  await place.turnOn();
  assert.deepEqual([place.asked, optionsIn(place.terminals.opened.at(-1)?.command)], [[sonnet], asOptions(sonnet)]);
});

test("of two bots at once one change stays, and a bot replaces only its own that still waits", async (context) => {
  const place = await changing(context);
  place.team().board.setModelChanger(cedar, true, 1);
  place.status("working");
  assert.deepEqual([place.byBot(), place.byBot(haiku, { session: 103 })], [{ kind: "saved", isOn: true }, { kind: "anotherWaits", name: "bay" }]);
  assert.equal(place.byBot(haiku).kind, "saved");
  assert.deepEqual([place.states(), place.view().change?.to], [[[bay, "cancelled"], [bay, "waiting"]], haiku]);
  place.answers.of = () => new Promise(() => undefined);
  place.status("idle");
  await place.pass(3000);
  assert.deepEqual([place.view().change?.kind, place.byBot(sonnet).kind], ["changing", "modelChanging"]);
});

test("a model that the user chooses in the terminal cancels the change of a bot that waits, and not one of the user", async (context) => {
  const place = await changing(context);
  place.status("working");
  place.byBot();
  await place.pass(1000);
  place.uses(haiku);
  place.status("idle");
  await place.done();
  assert.deepEqual([place.states(), place.asked, place.terminals.closed], [[[bay, "cancelled"]], [], []]);
  const answer = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => answer.promise;
  place.byBot();
  await place.pass(1000);
  place.uses(opus);
  answer.resolve({ kind: "accepted" });
  await place.done();
  assert.deepEqual([place.states(), place.terminals.closed], [[[bay, "cancelled"], [bay, "cancelled"]], []]);
  place.status("working");
  place.ask(sonnet);
  place.uses(haiku);
  place.status("idle");
  await place.done();
  assert.equal(place.view().change?.kind, "done");
});

test("a bot takes its waiting change back by asking for the model of now", async (context) => {
  const place = await changing(context);
  place.status("working");
  place.byBot();
  assert.equal(place.byBot(opus).kind, "saved");
  assert.deepEqual([place.states(), place.view().change?.to], [[[bay, "cancelled"], [bay, "waiting"]], opus]);
});

test("a change of the user that waits is never replaced by a bot, and the user replaces the one of a bot", async (context) => {
  const place = await changing(context);
  place.status("working");
  place.byBot();
  assert.equal(place.ask(haiku).kind, "saved");
  assert.deepEqual([place.byBot().kind, place.byBot(sonnet, { replacesUser: true }).kind], ["userWaits", "userWaits"]);
  assert.deepEqual([place.states(), place.view().change?.by], [[[bay, "cancelled"], [null, "waiting"]], null]);
});

test("the choice of the user is replaced only when the command says so, and the state has both choices", async (context) => {
  const place = await changing(context);
  place.ask(sonnet);
  await place.done();
  assert.equal(place.byBot(haiku).kind, "chosenByUser");
  assert.equal(place.byBot(haiku, { replacesUser: true }).kind, "saved");
  await place.done();
  const { change } = place.view();
  assert.deepEqual([change?.from, change?.to, change?.by?.replacesUser], [sonnet, haiku, true]);
  place.clock.now += hour;
  assert.equal(place.byBot(sonnet).kind, "saved", "the last choice is of a bot now");
});

test("a choice of the user stays theirs after a change of a bot that the service refused, and so does a model chosen in the terminal", async (context) => {
  const place = await changing(context);
  place.ask(sonnet);
  await place.done();
  place.answers.of = async () => ({ kind: "refused", words: null });
  place.byBot(haiku, { replacesUser: true });
  await place.done();
  assert.deepEqual([place.view().change?.kind, place.byBot(haiku).kind], ["refused", "chosenByUser"]);
  const other = await changing(context);
  other.byBot();
  await other.done();
  other.uses(haiku);
  assert.equal(other.byBot(opus).kind, "chosenByUser");
});

test("after an undo of the user no bot changes that model for 24 hours, also with the option, and the state says until when", async (context) => {
  const place = await changing(context);
  place.team().board.setModelChanger(cedar, true, 1);
  place.byBot();
  await place.done();
  assert.equal(place.current().undo(1, randomUUID()).kind, "saved");
  await place.done();
  const until = Number((place.rows("select ended_ms from model_change where id = 2")[0] as readonly unknown[])[0]) + day;
  assert.equal(place.view().heldUntilMilliseconds, until);
  for (const session of [102, 103]) assert.deepEqual(place.byBot(sonnet, { session, replacesUser: true }), { kind: "undoneByUser", untilMilliseconds: until });
  place.clock.now = until - 1;
  assert.equal(place.byBot(sonnet, { replacesUser: true }).kind, "undoneByUser");
  place.clock.now = until;
  assert.deepEqual([place.view().heldUntilMilliseconds, place.byBot().kind, place.byBot(sonnet, { replacesUser: true }).kind], [null, "chosenByUser", "saved"]);
});

test("an undo that didn't work holds the bots too, and one that the user cancelled doesn't", async (context) => {
  for (const isCancelled of [false, true]) {
    const place = await changing(context);
    place.byBot();
    await place.done();
    if (isCancelled) place.status("working");
    place.answers.of = async () => ({ kind: "failed", reason: "noAnswer", words: null });
    place.current().undo(1, randomUUID());
    if (isCancelled) place.current().cancel(2);
    await place.done();
    assert.equal(place.byBot(haiku).kind, isCancelled ? "saved" : "undoneByUser");
  }
});

test("bots change one bot twice in an hour, all together, and refused and cancelled changes count", async (context) => {
  const place = await changing(context);
  place.team().board.setModelChanger(cedar, true, 1);
  const first = place.clock.now;
  place.answers.of = async () => ({ kind: "refused", words: null });
  place.byBot();
  await place.done();
  place.status("working");
  place.byBot(haiku);
  place.current().cancel(2);
  assert.deepEqual(place.states(), [[bay, "refused"], [bay, "cancelled"]]);
  for (const session of [102, 103]) assert.deepEqual(place.byBot(sonnet, { session }), { kind: "limitOfBot", untilMilliseconds: first + hour });
  assert.equal(place.ask(haiku).kind, "saved", "the user has no limit");
  place.current().cancel(3);
  place.clock.now = first + hour;
  assert.equal(place.byBot().kind, "saved");
});

test("one bot asks for ten changes in an hour, and the changes of the user don't count", async (context) => {
  const place = await changing(context);
  const add = (author: number | null, count: number) => Array.from({ length: count }).forEach(() =>
    place.write(`insert into model_change (bot, request, model, effort, accepts, state, asked_ms, step_ms, ended_ms, author, author_reason) values (3, '${randomUUID()}', 'a', 'low', 'wait', 'cancelled', ${place.clock.now}, 1, 1, ${author}, ${author && "'x'"})`));
  add(null, 10);
  add(bay, 9);
  assert.equal(place.byBot().kind, "saved");
  place.current().cancel(20);
  assert.deepEqual(place.byBot(), { kind: "limitOfAuthor", untilMilliseconds: place.clock.now + hour });
});

const takeBack: readonly [string, (place: Place) => unknown][] = [["was taken back", ({ team }) => team().board.setModelChanger(bay, false, 2)], ["left with the bot", ({ team, clock }) => team().store.removeBot(bay, clock.now)]];

for (const [name, take] of takeBack) {
  test(`when the permission ${name}, the changes of that bot that didn't close a terminal are cancelled`, async (context) => {
    const place = await changing(context);
    const answer = Promise.withResolvers<QuestionAnswer>();
    place.answers.of = () => answer.promise;
    place.byBot();
    await place.pass(1000);
    place.write("insert into model_change (bot, request, model, effort, accepts, asked_ms, step_ms, author, author_reason) values (3, '00000000-0000-4000-8000-000000000001', 'a', 'low', 'wait', 1, 1, 2, 'x')");
    assert.deepEqual(place.states(), [[bay, "asking"], [bay, "waiting"]]);
    take(place);
    answer.resolve({ kind: "accepted" });
    await place.pass(5000);
    assert.deepEqual([place.states(), place.terminals.closed], [[[bay, "cancelled"], [bay, "cancelled"]], []]);
  });
}

test("a change whose terminal is closing when the permission is taken back goes on, but never waits again", async (context) => {
  for (const worksAgain of [false, true]) {
    const place = await changing(context);
    place.terminals.ignoresClose = true;
    place.byBot();
    await place.settle();
    assert.deepEqual(place.states(), [[bay, "closing"]]);
    place.team().board.setModelChanger(bay, false, 2);
    if (worksAgain) place.status("working");
    place.terminals.ignoresClose = worksAgain;
    await place.done();
    assert.deepEqual(place.states(), [[bay, worksAgain ? "cancelled" : "done"]]);
  }
});

test("the permission of another author, and a change of the user, don't end with the one that was taken back", async (context) => {
  const place = await changing(context);
  place.team().board.setModelChanger(cedar, true, 1);
  place.status("working");
  place.byBot();
  place.team().board.setModelChanger(cedar, false, 2);
  assert.deepEqual(place.states(), [[bay, "waiting"]]);
  place.ask(haiku);
  place.team().board.setModelChanger(bay, false, 2);
  assert.deepEqual(place.states(), [[bay, "cancelled"], [null, "waiting"]]);
});

test("two bots that wait for the same model at once ask it only once", async (context) => {
  const place = await changing(context);
  place.write("update bot set is_on = 0 where id = 3; update session set ended_ms = 1 where id = 103");
  const answer = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => answer.promise;
  place.byBot();
  assert.equal(place.byBot(sonnet, { name: "cedar" }).kind, "saved");
  await place.pass(1000);
  const started = place.current().turnOn(cedar);
  while (place.states().filter((row) => (row as readonly unknown[])[1] === "asking").length < 2) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(place.asked, [sonnet]);
  answer.resolve({ kind: "accepted" });
  await started;
  await place.done();
  assert.equal(place.view().change?.kind, "done");
  place.clock.now += hour;
  place.byBot(haiku);
  await place.done();
  assert.deepEqual(place.asked, [sonnet, haiku]);
});

test("the command shows the models, who made the last change and its result, and never the reason", async (context) => {
  const place = await changing(context);
  assert.match(await place.show(), /^ant uses claude-opus-5-6 with the effort high\.\nModels, with their efforts:\n(?: {2}claude-\S+: low, medium, high, xhigh, max\n?){4}$/);
  place.answers.of = async () => ({ kind: "refused", words: "no access" });
  place.byBot();
  await place.done();
  place.current().hide(1);
  assert.match(await place.show("ant", 103), /\nLast change, asked by bay: to claude-sonnet-5-6 with the effort low\. It was refused at \S+, because the account can't use this model\. The agent said: no access\n/);
  place.status("working");
  place.byBot(haiku);
  assert.match(await place.show(), /It waits for the end of the turn\n/);
  assert.doesNotMatch(await place.show(), new RegExp(reason));
  place.ask(sonnet);
  assert.match(await place.show(), /asked by the user: /);
  assert.deepEqual([(await place.command(102, { kind: "showModels", bot: "walnut" }))?.kind, await place.command(999, { kind: "showModels", bot: "ant" })], ["refused", null]);
});

test("the reason is needed, becomes one line without hidden characters, and never goes to the terminal of the changed bot", async (context) => {
  const place = await changing(context);
  const ask = async (text: string, model = sonnet.model) => {
    const answer = await place.command(102, { kind: "changeModel", bot: "ant", model, effort: "low", reason: text, replacesUser: false });
    return answer?.kind === "refused" ? answer.reason : answer?.kind;
  };
  assert.match((await ask(" \u200b\n")) ?? "", /needs a reason.*Nothing was changed\.$/);
  assert.match((await ask("é".repeat(501))) ?? "", /up to 500 characters/);
  assert.match((await ask("a", "claude-other")) ?? "", /It can use:\n {2}claude-\S+: low, .*\n[^]*Nothing was changed\.$/);
  assert.equal(await ask("saves\n\ttokens\u001b[201~\u200b now"), "modelAsked");
  await place.done();
  assert.equal(place.view().change?.by?.reason, "saves tokens[201~ now");
  assert.doesNotMatch(JSON.stringify([place.terminals.opened, place.rows("select text from message")]), /saves/);
});

test("the command takes its options in any order, and the server refuses a request that isn't whole", () => {
  const words = ["model", "ant", "--reason", "--effort", "--effort", "low", "--model", "m"];
  const asked = { kind: "changeModel", bot: "ant", model: "m", effort: "low", reason: "--effort", replacesUser: false };
  assert.deepEqual([actionOf(words), actionOf([...words, "--replaces-user"]), actionOf(["models", "ant"])], [asked, { ...asked, replacesUser: true }, { kind: "showModels", bot: "ant" }]);
  for (const wrong of [["models"], ["models", "ant", "x"], ["model", "ant"], words.slice(0, -2), [...words, "x"], [...words.slice(0, -1), ""], ["model", "ant", "--model", "a", "--model", "b", "--effort", "low"]]) assert.equal(actionOf(wrong), null);
  assert.deepEqual([sentActionOf(asked), sentActionOf({ kind: "showModels", bot: "ant" })], [asked, { kind: "showModels", bot: "ant" }]);
  for (const field of ["bot", "model", "effort", "reason", "replacesUser"]) assert.equal(sentActionOf({ ...asked, [field]: 1 }), null);
  assert.match(textOf({ kind: "modelAsked", bot: "ant", model: "m", effort: "low", isOn: false }), /ant is off, so it happens when the bot is turned on/);
});

test("only the page gives the permission, which leaves with the bot, and a restored copy opens without it", async (context) => {
  const { root, team, path, open } = await permissionPlace(context, { starters: [] });
  const has = (bot: number, from = team()) => from.board.permissions(bot)?.isModelChanger;
  const [route] = botModelChangerRoutes({ setModelChanger: (project, bot, isGiven) => (project === 1 ? team().board.setModelChanger(bot, isGiven, 5) : "notFound") });
  const ask = (bot: string, body: unknown) => (route?.answer({ parameters: { id: bot }, body } as never) as Answer | undefined)?.status;
  const given = { project: 1, isModelChanger: true };
  assert.equal(route?.pattern, "/api/board/bots/:id/model-changer");
  assert.deepEqual([ask("2", {}), ask("2", { project: 1, isOperator: true }), ask("9", given), ask("2", { ...given, project: 2 })], [400, 400, 404, 404]);
  assert.deepEqual([ask("2", given), has(biscuit), has(maple), team().board.permissions(biscuit)?.isOperator], [204, true, false, false]);
  assert.equal((await team().store.copyDaily("2026-12-26")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-26.db"), join(copy, "team.db"));
  assert.deepEqual([has(biscuit, await open(readMigrations(), copy)), has(biscuit)], [false, true]);
  assert.deepEqual([ask("2", { ...given, isModelChanger: false }), has(biscuit), ask("2", given)], [204, false, 204]);
  team().store.removeBot(biscuit, 7);
  assert.deepEqual(rowsIn(path, "select bot, name from permission"), []);
});

test("the update keeps every permission that was given before it", async (context) => {
  const migrations = readMigrations();
  const { path, open, team } = await permissionPlace(context, { starters: [biscuit], migrations: migrations.slice(0, migrations.findIndex(({ sql }) => sql.includes("'change models'"))) });
  const { board } = team();
  for (const give of [board.setManager, board.setOperator, board.setOrganizer, board.setRecorder]) give(maple, true, 1);
  const given = () => rowsIn(path, "select bot, name, given_ms from permission order by bot, name");
  const before = given();
  assert.equal(before.length, 5);
  await team().close();
  await open(migrations);
  assert.deepEqual(given(), before);
});

test("the command says why the agent gave no list, and changes nothing", async (context) => {
  const place = await changing(context);
  place.list.readOptions = async () => ({ kind: "notRead", words: "Please log in" });
  const answers = [await place.command(102, { kind: "showModels", bot: "ant" }), await place.command(102, { kind: "changeModel", bot: "ant", ...sonnet, reason, replacesUser: false })];
  for (const answer of answers) assert.match(answer?.kind === "refused" ? answer.reason : "", /didn't give its list of models\. Nothing was changed\. The agent said: Please log in$/);
  assert.deepEqual(place.states(), []);
});

test("the permission of the author keeps its change waiting, and no other permission or bot does", async (context) => {
  const place = await changing(context);
  place.team().board.setModelChanger(cedar, true, 1);
  place.team().board.setOrganizer(bay, true, 1);
  place.status("working");
  place.byBot();
  place.team().board.setModelChanger(bay, false, 2);
  assert.deepEqual(place.states(), [[bay, "cancelled"]]);
});

test("a model that another bot uses doesn't cancel the change", async (context) => {
  const place = await changing(context);
  place.write("update session set used_model = 'another', used_effort = 'low' where id = 103");
  place.byBot();
  await place.done();
  assert.deepEqual(place.states(), [[bay, "done"]]);
});

test("a choice of the user for another bot doesn't hold the change of this one", async (context) => {
  const place = await changing(context);
  place.write("insert into model_change (bot, request, model, effort, accepts, asked_ms, step_ms, state, ended_ms) values (3, '00000000-0000-4000-8000-000000000001', 'x', 'low', 'wait', 1, 1, 'done', 2)");
  assert.equal(place.byBot().kind, "saved");
});
