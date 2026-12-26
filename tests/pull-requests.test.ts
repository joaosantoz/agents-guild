import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createBoard } from "../server/core/team/board.ts";
import { openPullRequests, plainLink } from "../server/core/team/pull-requests.ts";
import { pullRequestActionOf } from "../server/command/pull-request-words.ts";
import { boardActionOf } from "../server/http/board-command.ts";
import { changeText, reviewerText } from "../web/board/text.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const link = "https://git.example.com/team/app/pull/51";
const other = "https://git.example.com/team/app/pull/7";

async function place(context: TestContext) {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  createBoard(team.board, () => 5).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
  const key = { project: 1, number: 1 };
  const asked = (from: string, words: readonly string[]) => runAs(team, from, ["card", "pr", "ONE-1", ...words]);
  const tell = async (from: string, ...words: readonly string[]) => {
    const { code, output, errors } = await asked(from, words);
    assert.deepEqual([code, errors], [0, ""], words.join(" "));
    return output;
  };
  const lines = () => team.board.history(key).filter(({ field }) => field === "pull_request");
  const refused = async (from: string, ...words: readonly string[]) => {
    const before = lines().length;
    const { code, errors } = await asked(from, words);
    assert.deepEqual([code, lines().length], [1, before], words.join(" "));
    return errors;
  };
  const waiting = () => openPullRequests(team.board.history(key)).map(({ number, openedBy, reviewer, waitsFor }) => ({ number, openedBy, reviewer, waitsFor }));
  const show = async () => (await runAs(team, "t1", ["board", "show", "ONE-1"])).output;
  return { ...team, key, tell, refused, lines, waiting, show };
}

test("each action is one line with the bot of the terminal, the hour, the link and why, and the card stays as it is", async (context) => {
  const { tell, lines, board, key, path } = await place(context);
  const before = board.card(key);
  assert.equal(await tell("t1", "opened", link, "--reviewer", "bay"), `ONE-1 now says that you opened ${link}\n`);
  await tell("t2", "returned", link, "A test is missing");
  await tell("t1", "opened", link);
  await tell("t2", "returned", link, "One more");
  await tell("t2", "approved", link);
  await tell("t2", "merged", link);
  assert.deepEqual(lines().map(({ author, value, previous, reason, reviewer }) => [author, value, previous, reason, reviewer]), [
    [{ kind: "bot", bot: 1 }, "opened", link, null, 2],
    [{ kind: "bot", bot: 2 }, "returned", link, "A test is missing", undefined],
    [{ kind: "bot", bot: 1 }, "opened", link, null, undefined],
    [{ kind: "bot", bot: 2 }, "returned", link, "One more", undefined],
    [{ kind: "bot", bot: 2 }, "approved", link, null, undefined],
    [{ kind: "bot", bot: 2 }, "merged", link, null, undefined],
  ]);
  assert.ok(lines().every(({ createdAtMilliseconds }) => createdAtMilliseconds > 0));
  assert.deepEqual(board.card(key), before);
  assert.deepEqual(rowsIn(path, "select (select count(*) from message), (select count(*) from card_run)"), [[0, 0]]);
});

test("the same action again makes no line, and the same one of another bot, for another reason or after a change does", async (context) => {
  const { tell, lines } = await place(context);
  await tell("t1", "opened", link);
  assert.equal(await tell("t1", "opened", `${link}/files?a=1#b`), `ONE-1 already says that you opened ${link}. Nothing changed.\n`);
  assert.equal(lines().length, 1);
  await tell("t1", "opened", link, "--reviewer", "bay");
  assert.match(await tell("t1", "opened", link), /Nothing changed/, "the reviewer stays the same");
  await tell("t2", "returned", link, "One");
  await tell("t2", "returned", link, "One");
  assert.equal(lines().length, 3);
  await tell("t2", "returned", link, "Two");
  await tell("t1", "returned", link, "Two");
  await tell("t1", "opened", other);
  await tell("t1", "opened", `${other}7`);
  assert.equal(lines().length, 7);
});

test("the card says whose turn it is in each open pull request, and a merged one leaves the list", async (context) => {
  const { tell, waiting, show } = await place(context);
  await tell("t1", "opened", link);
  assert.deepEqual(waiting(), [{ number: 51, openedBy: 1, reviewer: null, waitsFor: { step: "review", bot: null } }]);
  assert.match(await show(), new RegExp(`Open pull requests, by what the bots said:\\n {2}${link} {2}opened by ant, waits for the review\\n`));
  await tell("t1", "opened", link, "--reviewer", "bay");
  assert.deepEqual(waiting()[0]?.waitsFor, { step: "review", bot: 2 });
  await tell("t2", "returned", link);
  assert.deepEqual(waiting()[0]?.waitsFor, { step: "correction", bot: 1 });
  await tell("t1", "opened", link);
  assert.deepEqual(waiting()[0]?.waitsFor, { step: "review", bot: 2 }, "it goes back to the same reviewer");
  await tell("t2", "approved", link);
  await tell("t1", "opened", other);
  assert.deepEqual(waiting().map(({ number, waitsFor }) => [number, waitsFor.step]), [[7, "review"], [51, "merge"]]);
  const text = await show();
  assert.ok(text.includes(`ant opened ${link}, for bay to review\n`) && text.includes(`bay returned ${link}\n`) && text.includes(`${link}  approved by bay, waits for the merge\n`), text);
  await tell("t2", "merged", link);
  assert.deepEqual(waiting().map(({ number }) => number), [7]);
});

test("a review of a pull request that nobody said to have opened waits for nobody by name", async (context) => {
  const { tell, waiting } = await place(context);
  await tell("t2", "returned", link);
  assert.deepEqual(waiting(), [{ number: 51, openedBy: null, reviewer: 2, waitsFor: { step: "correction", bot: null } }]);
});

test("after a merge only opened is accepted, which takes back a merge told by mistake", async (context) => {
  const { tell, refused, waiting } = await place(context);
  await tell("t1", "opened", link);
  await tell("t1", "merged", link);
  assert.match(await refused("t2", "approved", link), /was merged\. If it wasn't, run opened again/);
  assert.match(await refused("t2", "merged", link), /was merged/);
  await tell("t1", "opened", link);
  assert.equal(waiting().length, 1);
});

test("a wrong link, reviewer, card or text saves nothing and says why", async (context) => {
  const { refused, team, path } = await place(context).then((made) => ({ ...made, team: made }));
  for (const wrong of ["http://git.example.com/a/pull/1", "git.example.com/a/pull/1", "javascript:alert(1)", "#51"]) assert.match(await refused("t1", "opened", wrong), /begins with https:\/\//);
  const withPassword = await refused("t1", "opened", "https://someone:hidden@git.example.com/a/pull/1");
  assert.match(withPassword, /has a user or a password/);
  assert.doesNotMatch(withPassword, /hidden/);
  assert.match(await refused("t1", "opened", `https://git.example.com/${"a".repeat(300)}`), /too long/);
  assert.match(await refused("t1", "opened", link, "--reviewer", "ant"), /another bot has to be its reviewer/);
  assert.match(await refused("t1", "opened", link, "--reviewer", "nobody"), /There is no bot nobody/);
  writeIn(path, "update bot set is_on = 0, archived_ms = 1 where id = 2");
  assert.match(await refused("t1", "opened", link, "--reviewer", "bay"), /The bot bay is archived, so it can't review/);
  assert.match(await refused("t1", "returned", link, " "), /The reason is empty/);
  assert.match(await refused("t1", "returned", link, "a\u001b[2J"), /control character/);
  for (const card of ["ONE-2", "TWO-1"]) assert.match((await runAs(team, "t1", ["card", "pr", card, "opened", link])).errors, /There is no card/);
  writeIn(path, "update card set removed_ms = 1");
  assert.match(await refused("t1", "opened", link), /There is no card/);
});

test("a link keeps only the address of the pull request", () => {
  assert.equal(plainLink("https://git.example.com/a/b/-/merge_requests/9/diffs?x=1"), "https://git.example.com/a/b/-/merge_requests/9");
  assert.equal(plainLink("https://git.example.com/changes/abc/?token=1#c"), "https://git.example.com/changes/abc");
  assert.equal(plainLink("https://GIT.example.com:443/a/pull/2/"), "https://git.example.com/a/pull/2");
});

test("the lines keep their place among the other lines of the card, also with a clock that goes back", async (context) => {
  const { board, key, tell } = await place(context);
  const rules = createBoard(board, () => 1);
  await tell("t1", "opened", link);
  rules.comment({ kind: "user" }, key, "between");
  await tell("t2", "approved", link);
  const made = rules.changeEpic({ kind: "user" }, 1, { kind: "create", name: "Plans" });
  assert.ok(made.kind === "epicChanged" && made.epic);
  rules.putInEpic({ kind: "user" }, key, made.epic.id);
  await tell("t2", "merged", link);
  assert.deepEqual(board.history(key).slice(-5).map(({ field, value }) => [field, value]), [["pull_request", "opened"], ["comment", "between"], ["pull_request", "approved"], ["epic", "Plans"], ["pull_request", "merged"]]);
});

const names = (bot: number) => (bot === 1 ? "ant" : "bay");

test("the page has a text for the line", () => {
  const line = { source: "pull_request", id: 1, author: { kind: "bot", bot: 1 }, field: "pull_request", previous: link, value: "opened", reason: null, createdAtMilliseconds: 1 } as const;
  assert.deepEqual([changeText(line, names).split(" ").at(-1), reviewerText({ ...line, reviewer: 2 }, names), reviewerText(line, names)], ["opened", ", for bay to review", ""]);
});

test("wrong words and fields that the command never sends are refused", () => {
  const good = { kind: "tellPullRequest", card: "ONE-1", action: "opened", link, reviewer: "bay", reason: null };
  assert.deepEqual(pullRequestActionOf(["pr", "ONE-1", "opened", link, "--reviewer", "bay"]), good);
  for (const words of [["pr"], ["pr", "ONE-1", "closed", link], ["pr", "ONE-1", "opened"], ["pr", "ONE-1", "opened", link, "why"], ["pr", "ONE-1", "opened", link, "--reviewer"], ["pr", "ONE-1", "approved", link, "--reviewer", "bay"], ["pr", "ONE-1", "approved", link, "--reviewer"], ["pr", "ONE-1", "merged", link, "a", "b"]]) assert.equal(pullRequestActionOf(words), null, words.join(" "));
  assert.deepEqual(boardActionOf(good), good);
  for (const wrong of [{ card: 1 }, { action: "closed" }, { link: null }, { reviewer: 2 }, { reviewer: undefined }, { action: "approved" }, { reason: 1 }]) assert.equal(boardActionOf({ ...good, ...wrong }), null, JSON.stringify(wrong));
});
