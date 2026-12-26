import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createAway, firstSentence, joinedPieces } from "../server/core/team/away.ts";
import { awayRoutes } from "../server/http/away.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const minute = 60_000;
const hour = 60 * minute;
type Options = Parameters<typeof createAway>[0];

async function night(context: TestContext, changes: Partial<Pick<Options, "off" | "limits">> = {}) {
  const world = await place(context, { starters: [biscuit, cedar] });
  const start = world.clock.now;
  const away = () => createAway({ store: world.team().away, off: () => [], limits: () => [], now: () => world.clock.now, ...changes });
  const at = (minutes: number) => start + minutes * minute;
  const piece = (bot: number | null, from: number, to: number) => writeIn(world.path, `insert into work_piece (bot, began_ms, last_ms) values (${bot}, ${at(from)}, ${at(to)})`);
  const finish = (run: number, state: string, minutes: number, text = "Done.", by = "bot") => {
    world.end(run, state, by);
    writeIn(world.path, `update card_run set ended_ms = ${at(minutes)}, started_ms = ${start - 1}, result_text = '${text.replaceAll("'", "''")}' where id = ${run}`);
  };
  const leave = () => away().act();
  const comeBack = (minutes: number) => {
    world.clock.now = at(minutes);
    return away().act();
  };
  const botIn = (bot: number) => away().read().bots.find((one) => one.bot === bot) ?? assert.fail(`the bot ${bot} isn't there`);
  return { ...world, away, at, piece, finish, leave, comeBack, botIn };
}

test("59 minutes without an action give nothing, and 60 give an absence from the last action", async (context) => {
  const { away, at, leave, comeBack, clock } = await night(context);
  assert.deepEqual(away().read(), { absence: null, known: [], bots: [], withoutWork: [] });
  assert.equal(leave(), null);
  assert.equal(comeBack(59), null);
  clock.now = at(59 + 60);
  assert.deepEqual(away().read().absence, { beganAtMilliseconds: at(59), endedAtMilliseconds: null });
  assert.equal(away().act(), at(119));
  assert.deepEqual(away().read().absence, { beganAtMilliseconds: at(59), endedAtMilliseconds: at(119) });
});

test("two pages make one absence, it stays until the next one, and a restart keeps it", async (context) => {
  const { away, at, leave, comeBack, restart, path } = await night(context);
  leave();
  assert.deepEqual([comeBack(120), away().act(), comeBack(121)], [at(120), at(120), at(120)]);
  await restart();
  assert.deepEqual(away().read().absence, { beganAtMilliseconds: at(0), endedAtMilliseconds: at(120) });
  assert.equal(comeBack(300), at(300));
  assert.deepEqual(rowsIn(path, "select * from presence"), [[1, at(300), at(121), at(300)]]);
});

test("the pieces are cut at the absence, and a short pause joins two only when the server saw it", async (context) => {
  const { away, at, piece, leave, comeBack, botIn } = await night(context);
  leave();
  piece(null, -10, 100);
  piece(null, 103, 500);
  piece(maple, -5, 10);
  piece(maple, 14, 20);
  piece(maple, 25, 30);
  piece(maple, 90, 100);
  piece(maple, 103, 110);
  comeBack(400);
  const span = (from: number, to: number) => ({ beganAtMilliseconds: at(from), endedAtMilliseconds: at(to) });
  assert.deepEqual(away().read().known, [span(0, 100), span(103, 400)]);
  assert.deepEqual(botIn(maple).pieces, [span(0, 20), span(25, 30), span(90, 100), span(103, 110)]);
  assert.deepEqual(joinedPieces([span(0, 1), span(2, 3)], []), [span(0, 1), span(2, 3)]);
});

test("the cards are the ones of their runs, and a card that failed and ended later says it", async (context) => {
  const { at, create, started, finish, leave, comeBack, botIn, away } = await night(context);
  leave();
  const [before, good, bad, late] = [create(), create(), create(), create()];
  finish(started(before), "done", -5);
  finish(started(good), "done", 10, "It works. The tests pass.");
  finish(started(bad), "failed", 20, "");
  finish(started(bad), "done", 40, "Fixed.");
  finish(started(late), "not finished", 50, "No time");
  comeBack(100);
  const { ended, failed } = botIn(maple);
  assert.deepEqual(ended.map(({ number, text, atMilliseconds }) => [number, text, atMilliseconds]), [[good, "It works.", at(10)], [bad, "Fixed.", at(40)]]);
  assert.deepEqual(failed.map(({ number, kind, endedLaterAtMilliseconds }) => [number, kind, endedLaterAtMilliseconds]), [[bad, "failed", at(40)], [late, "notFinished", null]]);
  assert.deepEqual(away().read().withoutWork, [biscuit, cedar]);
});

test("a wait and what the user cancelled aren't failures, and a card that leaves Done came back", async (context) => {
  const { at, create, started, finish, leave, comeBack, botIn, path, away } = await night(context);
  leave();
  const [waits, cancelled, back] = [create(), create(), create({ bot: biscuit })];
  finish(started(waits), "waiting", 10);
  finish(started(cancelled), "interrupted", 11, "", "user");
  writeIn(path, `insert into card_change (card, project, author, field, previous, value, created_ms) values (${back}, 1, 'user', 'place', 'done', 'doing', ${at(30)}), (${back}, 1, 'user', 'place', 'todo', 'doing', ${at(31)})`);
  comeBack(100);
  assert.deepEqual(botIn(biscuit).failed.map(({ number, kind, atMilliseconds }) => [number, kind, atMilliseconds]), [[back, "cameBack", at(30)]]);
  assert.equal(away().read().bots.length, 1);
});

test("who stopped comes first, then who failed, and then who ended more cards", async (context) => {
  const { at, create, started, finish, leave, comeBack, away } = await night(context, { off: () => [{ bot: cedar, reason: "terminal closed", sinceMilliseconds: 100 * 24 * hour + 5 * minute }] });
  leave();
  finish(started(create()), "done", 10);
  finish(started(create()), "done", 11);
  finish(started(create({ bot: biscuit }), cedar), "failed", 12);
  comeBack(100);
  const { bots } = away().read();
  assert.deepEqual(bots.map(({ bot }) => bot), [cedar, biscuit, maple]);
  assert.deepEqual(bots[0]?.stop, { kind: "off", reason: "terminal closed", sinceMilliseconds: at(5) });
});

test("a limit tells until when, and one from before the absence or that ended tells nothing", async (context) => {
  const limits = [{ bots: [maple], sinceMilliseconds: 0, untilMilliseconds: 9, hasEnded: false }];
  const { at, leave, comeBack, away } = await night(context, { limits: () => limits });
  leave();
  comeBack(100);
  assert.deepEqual(away().read().bots, []);
  limits[0] = { bots: [maple], sinceMilliseconds: at(20), untilMilliseconds: at(200), hasEnded: false };
  assert.deepEqual(away().read().bots.map(({ stop }) => stop), [{ kind: "limit", sinceMilliseconds: at(20), untilMilliseconds: at(200) }]);
  limits[0] = { bots: [maple], sinceMilliseconds: at(20), untilMilliseconds: at(30), hasEnded: true };
  assert.deepEqual(away().read().bots, []);
});

test("a bot had nothing to do only after an hour without work while another one worked", async (context) => {
  const { at, piece, leave, comeBack, botIn, create, started, path } = await night(context);
  leave();
  piece(null, 0, 300);
  piece(maple, 0, 60);
  piece(biscuit, 0, 110);
  comeBack(300);
  assert.equal(botIn(maple).stop, null);
  piece(biscuit, 110, 290);
  assert.deepEqual([botIn(maple).stop, botIn(biscuit).stop], [{ kind: "nothingToDo", sinceMilliseconds: at(60) }, null]);
  const run = started(create());
  writeIn(path, `update card_run set started_ms = ${at(50)} where id = ${run}`);
  assert.equal(botIn(maple).stop, null);
});

test("a bot whose own reminder waited at the end of the absence had something to do", async (context) => {
  const { at, piece, leave, comeBack, botIn, path } = await night(context);
  leave();
  piece(null, 0, 300);
  piece(maple, 0, 60);
  piece(biscuit, 0, 290);
  comeBack(300);
  const stop = { kind: "nothingToDo", sinceMilliseconds: at(60) };
  const reminder = (changes: string) => writeIn(path, `insert or replace into own_reminder (id, bot, text, set_ms, due_ms) values (1, ${maple}, 'x', ${at(50)}, ${at(400)}); update own_reminder set ${changes}`);
  reminder("bot = bot");
  assert.equal(botIn(maple).stop, null);
  for (const later of ["sent_ms", "cancelled_ms"]) {
    reminder(`${later} = ${at(301)}`);
    assert.equal(botIn(maple).stop, null, later);
    reminder(`${later} = ${at(200)}`);
    assert.deepEqual(botIn(maple).stop, stop, later);
  }
  reminder(`set_ms = ${at(301)}`);
  assert.deepEqual(botIn(maple).stop, stop, "set after it");
  reminder(`bot = ${biscuit}`);
  assert.deepEqual(botIn(maple).stop, stop, "of another bot");
});

test("the text of a card is one plain line with the first sentence, also with HTML or a very long one", () => {
  assert.equal(firstSentence("PR #12 is 1.5 times faster.\n\n<b>More</b> here."), "PR #12 is 1.5 times faster.");
  assert.equal(firstSentence("<script>alert(1)</script>\u202e **bold**"), "<script>alert(1)</script> **bold**");
  assert.equal(firstSentence("a".repeat(1_000_000))?.length, 200);
  assert.deepEqual([firstSentence(null), firstSentence(" \n ")], [null, null]);
});

test("the page sends no hour, and what it sends is ignored and never saved", async (context) => {
  const { away, comeBack, leave, at, path } = await night(context);
  leave();
  comeBack(70);
  const [read, act] = awayRoutes(away());
  const given = { parameters: {}, query: new URLSearchParams(), body: { lastAction: 1, typed: "SECRET" } } as never;
  assert.deepEqual(await act?.answer(given), { status: 200, body: { absenceEndedAtMilliseconds: at(70) } });
  assert.deepEqual(await read?.answer(given), { status: 200, body: away().read() });
  assert.ok(!JSON.stringify(rowsIn(path, "select * from presence")).includes("SECRET"));
});

test("the night keeps what an archived bot did, and doesn't list it as stopped or without work", async (context) => {
  const { away, at, piece, leave, comeBack, path } = await night(context);
  leave();
  piece(biscuit, 10, 20);
  piece(maple, 10, 119);
  comeBack(120);
  const shown = () => ({ bots: away().read().bots.map(({ bot, pieces, stop }) => [bot, pieces.length, stop?.kind ?? null]), withoutWork: away().read().withoutWork });
  assert.deepEqual(shown(), { bots: [[biscuit, 1, "nothingToDo"], [maple, 1, null]], withoutWork: [cedar] });
  writeIn(path, `update bot set is_on = 0, archived_ms = ${at(100)} where id in (${biscuit}, ${cedar})`);
  assert.deepEqual(shown(), { bots: [[maple, 1, null], [biscuit, 1, null]], withoutWork: [] });
});
