import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { receiptsIn } from "../server/core/ports/conversations.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { resultUsage } from "../server/command/result-words.ts";
import { resultActionOf } from "../server/http/result-command.ts";
import { commandOf, receiptOfTests, runAs, sessions, start, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

// Card 1 of ant was started and received by it.
async function received(context: TestContext) {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const { card } = createBoard(team.board, () => 5).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null }) as { readonly card: { readonly version: number } };
  const last = team.board.history({ project: 1, number: 1 }).at(-1) ?? assert.fail();
  assert.equal(createRuns(team.board, () => 5, () => null, "/t/bin/team").start({ project: 1, number: 1 }, { request: "x".repeat(36), version: card.version, lastLine: { source: last.source, id: last.id }, check: null, missing: null }).kind, "started");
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

test("a result can come from a file, and done and not-finished are the other ones", async (context) => {
  for (const [word, kind] of [["done", "done"], ["not-finished", "not finished"]] as const) {
    const { give, results } = await received(context);
    assert.equal((await give(["1", "--run", "1", word], { input: "Line one\nLine two" })).code, 0);
    assert.deepEqual(results(), [[kind, "Line one\nLine two"]]);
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
    assert.deepEqual(await start(folder, ["card", ...words]).result, { code: 2, output: "", errors: `Here, team is ${commandOf(folder)}\n${resultUsage}` }, words.join(" "));
  }
});

test("the socket refuses a result with fields that the command never sends", () => {
  const good = { kind: "giveResult", card: "ONE-1", run: 1, result: "done", text: "x" };
  assert.deepEqual(resultActionOf(good), good);
  for (const wrong of [{ kind: "x" }, { card: 1 }, { run: 0 }, { run: 1.5 }, { run: "1" }, { result: "cancelled" }, { text: null }]) assert.equal(resultActionOf({ ...good, ...wrong }), null);
});
