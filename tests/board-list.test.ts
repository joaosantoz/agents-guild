import assert from "node:assert/strict";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { cardFilter, everything, type Filter } from "../contract/board-filter.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { CardFilter } from "../server/core/ports/board.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { temporaryFolder } from "./team-folders.ts";

const user = { kind: "user" } as const;

// The cards 1 to 5 are in Done, where 2 got last, and 3 before it. The card 6 is in To do, 7 in Backlog, and 8 was removed from Done.
async function world(context: TestContext) {
  const { store, board: cards, works, boardPage, close } = await openTeam({ rules: deliveryRules, folder: join(temporaryFolder(context), "team"), now: () => 1 });
  context.after(close);
  ["one", "two"].forEach((name) => store.createProject({ name, cardPrefix: name.toUpperCase() }));
  const board = createBoard(cards, () => 1);
  const create = (project: number) => board.create(user, { project, title: "Example", details: "a long text", doneWhen: "another one", priority: null, cardKind: null, bot: null, ideaOf: null });
  const ask = (number: number, request: CardRequest) => assert.equal(board.change(user, { project: 1, number }, cards.card({ project: 1, number })?.version ?? 0, request).kind, "changed");
  const move = (number: number, place: "todo" | "done") => ask(number, { kind: "move", place, before: null });
  [1, 1, 1, 1, 1, 1, 1, 1, 2].forEach(create);
  [2, 1, 4, 5, 8, 3].forEach((number) => move(number, "done"));
  move(2, "todo");
  move(2, "done");
  ask(2, { kind: "edit", title: "Changed" });
  ask(1, { kind: "edit", title: "Changed later" });
  move(6, "todo");
  ask(8, { kind: "remove" });
  assert.equal(board.change(user, { project: 2, number: 1 }, 1, { kind: "move", place: "done", before: null }).kind, "changed");

  const read: { cards: number; works: (readonly number[] | undefined)[] } = { cards: 0, works: [] };
  const page = createBoardPage({
    team: "/t/bin/guild",
    store: { ...cards, cards: (project: number, filter: CardFilter) => {
      const lines = cards.cards(project, filter);
      read.cards += lines.length;
      return lines;
    } },
    works: { ...works, works: (of) => {
      read.works.push(of === "open" ? undefined : of.cards);
      return works.works(of);
    } },
    waits: { open: () => assert.fail() }, viewOf: () => assert.fail(), onMessage: () => undefined, identityOf: () => null, command: { path: "", limitMilliseconds: 1 },
    pageStore: boardPage, projects: () => [{ id: 1, cardPrefix: "ONE" }, { id: 2, cardPrefix: "TWO" }], botsOf: () => [], now: () => 1,
  });
  const list = (project: number, doneShown: number) => {
    const answer = page.list(project, doneShown) ?? assert.fail("no list");
    return [answer.lines.map(({ number }) => number), answer.doneCount];
  };
  const inDone = (changes: Partial<Filter>, shown = 20, project = 1) => {
    const answer = page.filterDone(project, shown, (prefix) => cardFilter({ ...everything, ...changes }, prefix)) ?? assert.fail("no answer");
    return [answer.lines.map(({ number }) => number), answer.matchCount, answer.doneCount];
  };
  return { cards, board, store, ask, page, boardPage, list, inDone, read };
}

test("the board has every card outside Done, and then the last ones that got to Done", async (context) => {
  const { list } = await world(context);
  assert.deepEqual([list(1, 2), list(1, 4), list(1, 50)], [[[7, 6, 2, 3], 5], [[7, 6, 2, 3, 5, 4], 5], [[7, 6, 2, 3, 5, 4, 1], 5]]);
  assert.deepEqual(list(2, 20), [[1], 1]);
});

test("the board reads only the cards that it shows, and only their work", async (context) => {
  const { list, read } = await world(context);
  list(1, 2);
  assert.deepEqual(read, { cards: 4, works: [[7, 6, 2, 3]] });
});

test("a filter looks at the whole column of Done, and gives the newest cards that match with the real counts", async (context) => {
  const { inDone, read, page } = await world(context);
  assert.deepEqual(inDone({ text: "changed" }, 1), [[2], 2, 5]);
  assert.deepEqual(read, { cards: 1, works: [[2]] });
  assert.deepEqual([inDone({ text: "changed" }), inDone({ text: " CHÁNGED later " }), inDone({ text: "one-4" }), inDone({ text: "nothing" })], [[[2, 1], 2, 5], [[1], 1, 5], [[4], 1, 5], [[], 0, 5]]);
  assert.deepEqual([inDone({}), inDone({ text: "one-8" }), inDone({ text: "one-6" }), inDone({}, 20, 2)], [[[2, 3, 5, 4, 1], 5, 5], [[], 0, 5], [[], 0, 5], [[1], 1, 1]]);
  assert.equal(page.filterDone(9, 20, () => () => true), null);
});

test("a filter in Done finds a bot, a priority and an epic, and the cards without one", async (context) => {
  const { board, store, ask, inDone } = await world(context);
  assert.equal(store.createBot({ project: 1, name: "maple", agent: "claude", folder: temporaryFolder(context), description: "", reusesFolder: false }, 1).kind, "created");
  assert.equal(board.changeEpic(user, 1, { kind: "create", name: "First" }).kind, "epicChanged");
  assert.equal(board.putInEpic(user, { project: 1, number: 4 }, 1).kind, "changed");
  ask(3, { kind: "assign", bot: 1 });
  ask(5, { kind: "edit", priority: "high" });
  assert.deepEqual([inDone({ bot: 1 }), inDone({ priority: "high" }), inDone({ epic: 1 })], [[[3], 1, 5], [[5], 1, 5], [[4], 1, 5]]);
  assert.deepEqual([inDone({ bot: "none" }), inDone({ epic: "none", text: "example" })], [[[2, 5, 4, 1], 4, 5], [[3, 5], 2, 5]]);
});

test("a list can leave Done out, or have only some numbers", async (context) => {
  const { cards } = await world(context);
  const numbers = (filter: CardFilter) => cards.cards(1, filter).map(({ number }) => number).toSorted();
  assert.deepEqual(
    [numbers({ isDone: false }), numbers({ isDone: true }), numbers({ numbers: [6, 3, 8, 90] }), numbers({ place: "done", numbers: [6, 3] }), numbers({ place: "done", isDone: false }), numbers({ numbers: [] })],
    [[6, 7], [1, 2, 3, 4, 5], [3, 6], [3], [], []],
  );
  assert.ok(cards.cards(1, {}).every((line) => !("details" in line) && line.title !== ""));
});
