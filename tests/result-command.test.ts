import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { receiptsIn } from "../server/core/ports/conversations.ts";
import { createResultCommand } from "../server/core/team/result-command.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { resultActionOf as wordsOf, resultUsage } from "../server/command/result-words.ts";
import { pullRequestUsage } from "../server/command/pull-request-words.ts";
import { startUsage } from "../server/command/start-words.ts";
import { decideAnswered } from "../server/core/team/run-results.ts";
import { answeredActionOf, resultActionOf } from "../server/http/result-command.ts";
import { commandOf, receiptOfTests, runAs, sessions, start, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

// Card 1 of ant was started and received by it.
async function received(context: TestContext) {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const { card } = createBoard(team.board, () => 5).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null }) as { readonly card: { readonly version: number } };
  const last = team.board.history({ project: 1, number: 1 }).at(-1) ?? assert.fail();
  assert.equal(createRuns(team.board, () => 5, () => null, "/t/bin/guild").start({ project: 1, number: 1 }, { request: "x".repeat(36), version: card.version, lastLine: { source: last.source, id: last.id }, check: null, missing: null }).kind, "started");
  writeIn(team.path, "insert into mark (text, delivery, kind, sending_ms) values ('sent', 1, 'message', 1)");
  const give = (words: readonly string[], { from = "t1", input }: { readonly from?: string; readonly input?: string } = {}) => runAs(team, from, ["card", "result", ...words], input);
  return { ...team, give, results: () => rowsIn(team.path, "select kind, text from card_result order by id") };
}

test("a bot gives each result in its terminal, and sees one receipt that the reader accepts", async (context) => {
  const { give, results, folder } = await received(context);
  const saved = { code: 0, output: `The result is saved, and counts when your turn ends. Receipt: guild-receipt-${receiptOfTests}\n`, errors: "" };
  const howToGoOn = `If the user answers in this conversation and not in the card, run this first, and then go on: ${commandOf(folder)} card answered ONE-1 --run 1\n`;
  assert.deepEqual(await give(["ONE-1", "--run", "1", "needs-user", "Which one?"]), { ...saved, output: saved.output + howToGoOn });
  assert.deepEqual(receiptsIn(saved.output), [receiptOfTests]);
  assert.deepEqual(results(), [["needs user", "Which one?"]]);
});

test("a result can come from a file, and done, waiting and not-finished are the other ones", async (context) => {
  for (const [word, kind, isWait] of [["done", "done", 0], ["waiting", "not finished", 1], ["not-finished", "not finished", 0]] as const) {
    const { give, results, path } = await received(context);
    assert.equal((await give(["1", "--run", "1", word, ...(kind === "done" ? ["-"] : [])], { input: "Line one\nLine two" })).code, 0);
    assert.deepEqual(results(), [[kind, "Line one\nLine two"]]);
    assert.deepEqual(rowsIn(path, "select is_wait from card_result"), [[isWait]]);
  }
});

test("a refused result saves nothing, says why, and never tells the number of the run", async (context) => {
  const { give, results, path } = await received(context);
  const refused = async (words: readonly string[], from?: string) => {
    const { code, errors } = await give(words, from === undefined ? {} : { from });
    assert.equal(code, 1);
    assert.doesNotMatch(errors, /--run|run \d/);
    return errors;
  };
  for (const [words, from] of [[["ONE-1", "--run", "7", "done", "x"]], [["ONE-2", "--run", "1", "done", "x"]], [["TWO-1", "--run", "1", "done", "x"]], [["ONE-1", "--run", "1", "done", "x"], "t2"]] as const) {
    assert.match(await refused(words, from), /^This isn't a run of \S+ that you received\..* Nothing was saved\.\n$/);
  }
  assert.match(await refused(["ONE-1", "--run", "1", "done", " "]), /^The text of the result is empty\. Nothing was saved\.\n$/);
  writeIn(path, "update card_run set state = 'cancelled', reason = 'x', ended_by = 'user', ended_ms = 1, after_change = 1, step = 1");
  assert.match(await refused(["ONE-1", "--run", "1", "done", "x"]), /has already ended, so it takes no more results/);
  assert.deepEqual(results(), []);
});

test("a result for an ended run says the number of the open run of the same card and bot, and no other", async (context) => {
  const { give, results, path, board } = await received(context);
  const errors = async () => (await give(["ONE-1", "--run", "1", "done", "x"])).errors;
  const ended = "This run of ONE-1 has already ended, so it takes no more results.";
  writeIn(path, "update card_run set state = 'cancelled', reason = 'x', ended_by = 'user', ended_ms = 1, after_change = 1, step = 1");
  createBoard(board, () => 5).create({ kind: "user" }, { project: 1, title: "Other", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
  const next = (id: number, bot: number, card = 1) => writeIn(path, `create temp table copy as select * from card_run where id = 1; update copy set id = ${id}, bot = ${bot}, card = ${card}, request = null, state = 'open', reason = null, ended_by = null, ended_ms = null, after_change = null, step = null; insert into card_run select * from copy`);
  next(7, 2);
  assert.equal(await errors(), `${ended} Nothing was saved.\n`);
  writeIn(path, "delete from card_run where id = 7");
  next(8, 1, 2);
  assert.equal(await errors(), `${ended} Nothing was saved.\n`);
  writeIn(path, "delete from card_run where id = 8");
  next(9, 1);
  assert.equal(await errors(), `${ended} ONE-1 has the open run 9, whose message still waits in your queue. End your turn to receive it, and then use --run 9. Nothing was saved.\n`);
  writeIn(path, `create temp table sent as select * from message where run = 1; update sent set id = 90, run = 9; insert into message select * from sent;
    insert into delivery (id, message, project, bot) select 90, 90, project, bot from delivery where id = 1;
    insert into mark (text, delivery, kind, sending_ms) values ('next', 90, 'message', 2)`);
  assert.equal(await errors(), `${ended} ONE-1 has the open run 9: use --run 9. Nothing was saved.\n`);
  assert.deepEqual(results(), []);
});

test("an open run whose result is being checked is named without the advice to use it", async () => {
  const given = { kind: "runEnded", openRun: { id: 9, wasSent: true, isInCheck: true } } as const;
  const command = createResultCommand({ placeOf: () => ({ project: 1, bot: 1, cardPrefix: "ONE", bots: [] }) }, { give: () => given }, { find: () => assert.fail() });
  const answer = await command(1, { kind: "giveResult", card: "ONE-1", run: 1, result: "done", text: "x", worktree: null, waitsFor: null });
  assert.deepEqual(answer, { kind: "refused", reason: "This run of ONE-1 has already ended, so it takes no more results. ONE-1 has the open run 9, and the app is checking its result. Nothing was saved." });
});

test("wrong words show how to use the command, without the number of the run", async (context) => {
  const { folder } = await teamIn(context);
  for (const words of [[], ["result"], ["result", "ONE-1", "done", "x"], ["result", "ONE-1", "--run", "0", "done", "x"], ["result", "ONE-1", "--run", "1", "finished", "x"], ["result", "ONE-1", "--run", "1", "done", "x", "y"]]) {
    assert.deepEqual(await start(folder, ["card", ...words]).result, { code: 2, output: "", errors: `Here, guild is ${commandOf(folder)}\n${resultUsage}\n${startUsage}\n${pullRequestUsage}` }, words.join(" "));
  }
});

test("a bot closes its question in the terminal, and a refusal says why and never tells the number of the run", async (context) => {
  const team = await received(context);
  const answered = (from: string, ...words: readonly string[]) => runAs(team, from, ["card", "answered", ...words]);
  const refused = async (from: string, ...words: readonly string[]) => {
    const { code, errors } = await answered(from, ...words);
    assert.equal(code, 1);
    assert.doesNotMatch(errors, /--run|run \d/);
    return errors;
  };
  assert.match(await refused("t1", "ONE-1", "--run", "1"), /^ONE-1 doesn't ask the user anything now\..* Nothing was saved\.\n$/);
  writeIn(team.path, "update card_run set state = 'needs user', asked_ms = 5");
  assert.match(await refused("t1", "ONE-1", "--run", "1"), /^The app has no message of the user that reached you after the question\./);
  for (const [from, card, run] of [["t2", "ONE-1", "1"], ["t1", "ONE-2", "1"], ["t1", "TWO-1", "1"], ["t1", "ONE-1", "7"]] as const) assert.match(await refused(from, card, "--run", run), /^This isn't a run of/);
  writeIn(team.path, `insert into message (id, project, author, text, created_ms) values (90, 1, 'user', 'The second', 6); insert into delivery (id, message, project, bot) values (90, 90, 1, 1); insert into mark (text, delivery, kind, sending_ms) values ('told', 90, 'message', 7); update delivery set state = 'finished', session = (select id from session where bot = 1), mark = 'told', sending_ms = 7, arrived_ms = 7, ended_ms = 8 where id = 90`);
  assert.deepEqual(await answered("t1", "one-1", "--run", "1"), { code: 0, output: "The question of ONE-1 is closed, and the same work goes on. When you finish, give the result.\n", errors: "" });
  assert.deepEqual(rowsIn(team.path, "select state, answered_in from card_run"), [["open", 90]]);
  assert.equal((await answered("t1", "ONE-1", "--run", "1", "x")).code, 2);
});

test("a question of a Check isn't closed by a message", () => {
  const run = { card: 1, bot: 1, hasEnded: false, wasSent: true, isInCheck: true, worktreeBase: null, openRun: null };
  assert.deepEqual(decideAnswered({ bot: 1, run, asks: "check", turn: 5, hasNewResult: false, wasAnsweredInThisTurn: false }, 1), { kind: "checkAsks" });
});

test("the socket refuses a result with fields that the command never sends", () => {
  const good = { kind: "giveResult", card: "ONE-1", run: 1, result: "done", text: "x", worktree: null, waitsFor: null };
  assert.deepEqual(resultActionOf(good), good);
  const closes = { kind: "closeQuestion", card: "ONE-1", run: 1 };
  assert.deepEqual([closes, { ...closes, card: 1 }, { ...closes, run: 0 }, { ...closes, kind: "x" }].map(answeredActionOf), [closes, null, null, null]);
  for (const wrong of [{ kind: "x" }, { card: 1 }, { run: 0 }, { run: 1.5 }, { run: "1" }, { result: "cancelled" }, { text: null }, { worktree: 1 }, { waitsFor: 1 }]) assert.equal(resultActionOf({ ...good, ...wrong }), null);
});

test("a worktree goes from the terminal to the server, and is refused with its reason and without a saved result", async (context) => {
  const { give, results, path } = await received(context);
  const refused = await give(["ONE-1", "--run", "1", "done", "It works", "--worktree", "/trees/one"]);
  assert.deepEqual([refused.code, refused.errors], [1, "The user didn't allow a worktree for the Check of this card, so --worktree isn't accepted. Without it, the Check looks at your folder. Nothing was saved.\n"]);
  writeIn(path, "insert into card_check (card, project, command, folder, folder_identity, allows_worktree, team, team_folder, after_change, step, created_ms) values (1, 1, 'true', '/base', '1 /base', 1, 'x', 'x', 1, 9, 1); update card_run set check_at_start = 1");
  assert.match((await give(["ONE-1", "--run", "1", "done", "It works", "--worktree", "/trees/one"])).errors, /couldn't confirm that this folder is a worktree.* Nothing was saved\.\n$/);
  assert.match((await give(["ONE-1", "--run", "1", "needs-user", "Which?", "--worktree", "/trees/one"])).errors, /^--worktree is only for done\./);
  assert.deepEqual(results(), []);
  assert.equal((await give(["ONE-1", "--run", "1", "done", "It works"])).code, 0, "the run is still open");
});

test("the words of a result can end with a worktree or another card, also when the text comes from a file", () => {
  const words = ["result", "ONE-1", "--run", "1", "done"];
  const asked = (...more: readonly string[]) => wordsOf([...words, ...more]);
  assert.deepEqual([asked("x", "--worktree", "/a")?.worktree, asked("x", "--worktree", "/a")?.text, asked("x")?.worktree], ["/a", "x", null]);
  assert.deepEqual([asked("--worktree", "/a")?.text, asked("--worktree", "/a")?.worktree], ["-", "/a"]);
  assert.deepEqual([asked("x", "--card", "ONE-2")?.waitsFor, asked("x", "--card", "ONE-2")?.worktree, asked("--card", "ONE-2")?.text, asked("x")?.waitsFor], ["ONE-2", null, "-", null]);
  assert.deepEqual([asked("x", "--worktree"), asked("x", "y", "--worktree", "/a")], [null, null]);
});
