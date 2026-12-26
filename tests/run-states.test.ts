import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { RunStatesAnswer } from "../contract/work.ts";
import { reasonTexts } from "../server/core/ports/deliveries.ts";
import { runReasons } from "../server/core/ports/runs.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { runStatesRoute } from "../server/http/conversation.ts";
import { reply, started } from "./card-world.ts";
import { complete } from "./delivering-world.ts";

async function shown(context: TestContext, cards = 1) {
  const world = await started(context, cards);
  const page = () => {
    const { board: store, boardPage, works, store: team, waits } = world.team();
    return createBoardPage({ team: "/t/bin/guild", store, works, waits: createCardWaits({ board: store, store: waits, onChange: () => undefined, now: () => world.clock.now }), viewOf: () => ({ kind: "known", total: 0, keys: [], works: [] }), onMessage: () => undefined, identityOf: world.identityOf, command: { path: "/bin", limitMilliseconds: 1 }, pageStore: boardPage, projects: team.projects, botsOf: team.bots, now: () => world.clock.now });
  };
  const states = (...runs: readonly number[]) => page().runStates(1, runs).runs;
  const kinds = (...runs: readonly number[]) => states(...runs).map(({ run, work }) => [run, work.kind]);
  const ends = (state: string, reason: string, by = "app") => world.write(`update card_run set state = '${state}', reason = '${reason}', ended_by = '${by}', ended_ms = 5, version = version + 1, after_change = (select max(id) from card_change where card = card_run.card), step = 1 where id = 1`);
  return { ...world, page, states, kinds, endsWith: ends };
}

test("each run of the messages of a bot has its own state, and one that ended has the hour of its end", async (context) => {
  const world = await shown(context, 2);
  assert.deepEqual(world.kinds(1, 2), [[1, "working"], [2, "waitsForBot"]]);
  assert.ok(world.states(1, 2).every((state) => !("endedAtMilliseconds" in state)));
  world.gives("needs user", "Which one?");
  await world.ends(reply("I asked"), complete);
  assert.deepEqual(world.kinds(1), [[1, "needsUser"]]);
  world.answer("The first");
  assert.deepEqual(world.kinds(1), [[1, "answerWaits"]]);
});

test("each end of a run has its own state and its hour", async (context) => {
  const cases = [
    ["done", "", "done"], ["not finished", "", "notFinished"], ["failed", "the agent ended", "failed"], ["interrupted", reasonTexts.stoppedByUser, "interrupted"], ["interrupted", reasonTexts.terminalEnded, "interrupted"],
    ["cancelled", runReasons.restored, "cancelledByCopy"], ["cancelled", "the card left Doing", "closedByMove"],
    ["cancelled", runReasons.startedAgain, "startedAgain"], ["cancelled", runReasons.cancelledByUser, "cancelled"], ["cancelled", runReasons.startTakenBack, "cancelled"],
  ] as const;
  const world = await shown(context);
  for (const [state, reason, kind] of cases) {
    world.endsWith(state, reason);
    assert.deepEqual(world.states(1).map(({ run, work, endedAtMilliseconds }) => [run, work.kind, endedAtMilliseconds]), [[1, kind, 5]], `${state}: ${reason}`);
  }
});

test("a card that was started twice has two runs, and each one keeps its own state", async (context) => {
  const world = await shown(context);
  world.gives("not finished", "The first try");
  await world.ends(reply("I stopped"), complete);
  const [first] = world.states(1);
  world.startCard(1);
  assert.deepEqual(world.kinds(1, 2), [[1, "notFinished"], [2, "waitsForBot"]]);
  assert.deepEqual(world.states(1), [first]);
  const runs = world.queue().view().bots.flatMap(({ deliveries }) => deliveries.map(({ ofCard }) => ofCard?.run));
  assert.deepEqual(runs, [2]);
});

test("a removed card keeps the state of its runs", async (context) => {
  const world = await shown(context);
  world.gives("done");
  await world.ends(reply("Ready"), complete);
  world.ask({ kind: "remove" });
  assert.deepEqual(world.kinds(1), [[1, "done"]]);
});

test("a run of another bot, one that sent nothing and one that doesn't exist aren't in the answer", async (context) => {
  const world = await shown(context, 2);
  assert.deepEqual(world.page().runStates(2, [1, 2]).runs, []);
  world.write("update message set run = null, run_part = null where run = 2");
  assert.deepEqual(world.kinds(1, 2, 99), [[1, "working"]]);
});

test("the mark in the state of the page changes with each state of a run, and only then", async (context) => {
  const world = await shown(context, 2);
  const marks = [world.page().revision()];
  assert.equal(world.page().revision(), marks[0]);
  world.gives("done");
  await world.ends(reply("Ready"), complete);
  marks.push(world.page().revision());
  assert.deepEqual(world.kinds(1, 2), [[1, "done"], [2, "working"]]);
  world.write("update delivery set state = 'unconfirmed' where ended_ms is null");
  marks.push(world.page().revision());
  assert.deepEqual(world.kinds(2), [[2, "notConfirmed"]]);
  assert.equal(new Set(marks).size, 3);
});

test("the route takes 1 to 50 numbers of runs", async () => {
  const asked: (readonly unknown[])[] = [];
  const answerOf = (bot: number, runs: readonly number[]): RunStatesAnswer => {
    asked.push([bot, runs]);
    return { nowMilliseconds: 7, runs: [] };
  };
  const { answer, pattern } = runStatesRoute(answerOf);
  const ask = async (id: string, runs: string) => answer({ parameters: { id }, query: new URLSearchParams({ runs }), body: null });
  assert.equal(pattern, "/api/team/bots/:id/runs");
  assert.deepEqual(await ask("1", "3,4"), { status: 200, body: { nowMilliseconds: 7, runs: [] } });
  const statuses = [await ask("x", "1"), await ask("1", ""), await ask("1", "1,b"), await ask("1", Array(51).fill(1).join()), await ask("1", Array(50).fill(1).join())].map(({ status }) => status);
  assert.deepEqual([statuses, asked[0]], [[404, 400, 400, 400, 200], [1, [3, 4]]]);
});
