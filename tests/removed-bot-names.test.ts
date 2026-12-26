import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { changeText, namesWith } from "../web/board/text.ts";
import { waitedStateText } from "../web/board/wait-list.ts";
import { biscuit, cedar, key, maple, place } from "./bot-start-world.ts";

async function board(context: TestContext, starters = [biscuit]) {
  const world = await place(context, { starters });
  const page = () => {
    const { board: store, works, boardPage, store: team, waits } = world.team();
    const now = () => world.clock.now;
    return createBoardPage({ team: "/t/bin/guild", store, works, waits: createCardWaits({ board: store, store: waits, onChange: () => undefined, now }), viewOf: () => ({ kind: "notKnown" }), onMessage: () => undefined, identityOf: () => null, command: { path: "/bin", limitMilliseconds: 1 }, pageStore: boardPage, projects: team.projects, botsOf: team.bots, now });
  };
  const open = (number = 1) => page().open(key(number)) ?? assert.fail(`no card ${number}`);
  const presentName = (id: number) => world.team().store.bots(1).find((bot) => bot.id === id)?.name ?? "a removed bot";
  const names = (number = 1) => namesWith(open(number).removedBots ?? [], presentName);
  const texts = (number = 1) => open(number).history.map((change) => changeText(change, names(number)));
  const remove = (...bots: readonly number[]) => bots.forEach((bot) => assert.equal(world.team().store.removeBot(bot, world.clock.now), "removed"));
  const createBot = (name: string) => {
    const folder = join(world.root, `${name} again`);
    mkdirSync(folder);
    const created = world.team().store.createBot({ project: 1, name, agent: "claude", folder, description: "", reusesFolder: false }, 1);
    return created.kind === "created" ? created.id : assert.fail(created.kind);
  };
  return { ...world, page, open, names, texts, remove, createBot };
}

test("each line by two removed bots has the name of its bot, and a present bot appears as before", async (context) => {
  const { team, create, ask, started, end, texts, open, remove } = await board(context, [maple]);
  team().board.setManager(biscuit, true, 1);
  create({ isApproved: false });
  ask(1, { kind: "approve", reason: "It is clear" }, { kind: "bot", bot: biscuit });
  [maple, biscuit, cedar].forEach((bot) => team().board.comment(key(1), { kind: "bot", bot }, "Example", 1));
  end(started(1, maple), "done", "bot");
  ask(1, { kind: "assign", bot: cedar });
  assert.equal("removedBots" in open(), false);
  remove(maple, biscuit);
  assert.deepEqual(open().removedBots, [{ id: maple, name: "maple" }, { id: biscuit, name: "biscuit" }]);
  assert.deepEqual(texts(), [
    "You created the card",
    "biscuit (removed) approved it",
    "maple (removed) commented",
    "biscuit (removed) commented",
    "cedar commented",
    "maple (removed) moved it from Backlog to Doing",
    "maple (removed) gave a result: done · Started by maple (removed)",
    "You changed the bot from maple (removed) to cedar",
  ]);
});

test("a new bot with the name of a removed one isn't mixed with it", async (context) => {
  const { team, create, texts, remove, createBot } = await board(context);
  create();
  const { board: cards } = team();
  cards.comment(key(1), { kind: "bot", bot: maple }, "Example", 1);
  remove(maple);
  cards.comment(key(1), { kind: "bot", bot: createBot("maple") }, "Example", 1);
  assert.deepEqual(texts().filter((text) => text.endsWith("commented")), ["maple (removed) commented", "maple commented"]);
});

test("a card says only the removed bots that appear in it, also the one that moved a waited card to Done", async (context) => {
  const { team, create, ask, open, names, remove } = await board(context);
  team().board.setManager(cedar, true, 1);
  [create({ bot: null }), create({ bot: null }), create({ bot: null })].forEach((number) => ask(number, { kind: "move", place: "todo", before: null }));
  ask(2, { kind: "move", place: "done", before: null }, { kind: "bot", bot: cedar });
  team().waits.change(key(1), 2, () => ({ kind: "add" }), 1);
  remove(cedar, maple);
  assert.deepEqual([open(1).removedBots, open(3).removedBots], [[{ id: cedar, name: "cedar" }], undefined]);
  assert.deepEqual(open(1).waitsFor.map((card) => waitedStateText(card, names(1))), ["cedar (removed) moved it to Done"]);
});

test("the page reads the open card again when a bot is removed, and the list of cards stays as it was", async (context) => {
  const { team, page, create, remove } = await board(context);
  create({ bot: null });
  team().board.comment(key(1), { kind: "bot", bot: cedar }, "Example", 1);
  const before = [page().revision(), page().list(1, 20)] as const;
  remove(cedar);
  assert.notEqual(page().revision(), before[0]);
  assert.deepEqual(page().list(1, 20), before[1]);
});

test("an open card writes every name with the ones of the removed bots", () => {
  const [, template = ""] = readFileSync(new URL("../web/board/CardDetails.vue", import.meta.url), "utf8").split("<template>");
  assert.match(template, /changeText\(change, nameIn\)/);
  assert.doesNotMatch(template, /botName/);
});
