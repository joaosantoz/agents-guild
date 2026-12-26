import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { receiptsIn } from "../server/core/ports/conversations.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { resultActionOf as wordsOf, resultUsage } from "../server/command/result-words.ts";
import { pullRequestUsage } from "../server/command/pull-request-words.ts";
import { startUsage } from "../server/command/start-words.ts";
import { resultActionOf } from "../server/http/result-command.ts";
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
  const { give, results } = await received(context);
  const saved = { code: 0, output: `The result is saved, and counts when your turn ends. Receipt: guild-receipt-${receiptOfTests}\n`, errors: "" };
  assert.deepEqual(await give(["ONE-1", "--run", "1", "needs-user", "Which one?"]), saved);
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

test("wrong words show how to use the command, without the number of the run", async (context) => {
  const { folder } = await teamIn(context);
  for (const words of [[], ["result"], ["result", "ONE-1", "done", "x"], ["result", "ONE-1", "--run", "0", "done", "x"], ["result", "ONE-1", "--run", "1", "finished", "x"], ["result", "ONE-1", "--run", "1", "done", "x", "y"]]) {
    assert.deepEqual(await start(folder, ["card", ...words]).result, { code: 2, output: "", errors: `Here, guild is ${commandOf(folder)}\n${resultUsage}\n${startUsage}\n${pullRequestUsage}` }, words.join(" "));
  }
});

test("the socket refuses a result with fields that the command never sends", () => {
  const good = { kind: "giveResult", card: "ONE-1", run: 1, result: "done", text: "x", worktree: null, waitsFor: null };
  assert.deepEqual(resultActionOf(good), good);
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
  assert.deepEqual([asked("x", "--worktree", "/a")?.action.worktree, asked("x", "--worktree", "/a")?.action.text, asked("x")?.action.worktree], ["/a", "x", null]);
  assert.deepEqual([asked("--worktree", "/a")?.fieldFromInput, asked("--worktree", "/a")?.action.worktree], ["text", "/a"]);
  assert.deepEqual([asked("x", "--card", "ONE-2")?.action.waitsFor, asked("x", "--card", "ONE-2")?.action.worktree, asked("--card", "ONE-2")?.fieldFromInput, asked("x")?.action.waitsFor], ["ONE-2", null, "text", null]);
  assert.deepEqual([asked("x", "--worktree"), asked("x", "y", "--worktree", "/a")], [null, null]);
});
