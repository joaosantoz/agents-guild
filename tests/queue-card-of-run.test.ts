import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { asked, reply, started, toTodo, type World } from "./card-world.ts";
import { complete, limited } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";

const hour = 3_600_000;
const open = (world: World, bot = 1) => world.queue().view().bots.find((one) => one.bot === bot)?.deliveries ?? [];
const runs = (world: World) => world.rows("select card.number || ' ' || card_run.state from card_run join card on card.id = card_run.card order by card_run.id").flat().map(String);

async function atLimit(context: TestContext): Promise<World> {
  const world = await started(context);
  world.tell(1, limited(world.clock.now + hour));
  world.status(1, "error");
  await world.look(1);
  await world.advance(4000);
  return world;
}

async function inDoubt(context: TestContext): Promise<World> {
  const world = await started(context);
  world.write("update delivery set state = 'unconfirmed'");
  return world;
}

async function inDoubtAfterTheRun(context: TestContext): Promise<World> {
  const world = await inDoubt(context);
  world.write("update card_run set state = 'needs user'");
  world.ask(toTodo);
  return world;
}

async function reminded(context: TestContext): Promise<World> {
  const world = await started(context, 1, { reminds: true });
  await world.ends(reply("I stopped"), complete);
  world.queue().pause();
  await world.advance(26_000);
  return world;
}

async function answered(context: TestContext): Promise<World> {
  const world = await asked(context);
  world.queue().pause();
  assert.equal(world.answer("The first").kind, "answered");
  return world;
}

async function writtenByTheUser(context: TestContext): Promise<World> {
  const world = await started(context);
  world.fromUser("hello", 1);
  return world;
}

async function calledInARoom(context: TestContext): Promise<World> {
  const world = await started(context);
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [1] }, 1);
  writeInRoom(world.team().rooms, 1, "@maple look", world.clock.now);
  await world.look(1);
  return world;
}

async function commentedOn(context: TestContext): Promise<World> {
  const world = await writtenByTheUser(context);
  world.team().board.comment({ project: 1, number: 1 }, { kind: "user" }, "Example", world.clock.now);
  return world;
}

async function toldToTheStarter(context: TestContext): Promise<World> {
  const world = await started(context, 2);
  world.queue().pause();
  world.write("update card_run set started_by = 2 where id = 1");
  world.gives("done");
  await world.ends(complete);
  return world;
}

const cases = [
  { name: "the first message of a card that waits", prepare: (context: TestContext) => started(context, 2), way: "cancel", card: 2, end: "cancelled" },
  { name: "a message that stopped at the limit", prepare: atLimit, way: "giveUp", card: 1, end: "interrupted" },
  { name: "a message in doubt", prepare: inDoubt, way: "cancel", card: 1, end: "cancelled" },
  { name: "a reminder that waits", prepare: reminded, way: "cancel", card: 1, end: "cancelled" },
  { name: "an answer of the user that waits", prepare: answered, way: "cancel", card: 1, end: "cancelled" },
  { name: "a message in doubt whose run already ended", prepare: inDoubtAfterTheRun, way: "cancel", card: undefined, end: null },
  { name: "a message of the user", prepare: writtenByTheUser, way: "cancel", card: undefined, end: null },
  { name: "a message of the user after a comment on the card", prepare: commentedOn, way: "cancel", card: undefined, end: null },
  { name: "a call in a room", prepare: calledInARoom, way: "cancel", card: undefined, end: null },
  { name: "a result told to the bot that started the card", prepare: toldToTheStarter, way: "cancel", card: undefined, end: null, bot: 2 },
] as const;

for (const { name, prepare, way, card, end, ...other } of cases) {
  test(`${name} ${card ? "has the card that ends with it" : "has no card, and no card ends with it"}`, async (context) => {
    const world = await prepare(context);
    const delivery = open(world, "bot" in other ? other.bot : 1).at(-1) ?? assert.fail("nothing is open");
    assert.ok(delivery.waysOut.includes(way), delivery.waysOut.join());
    assert.equal(delivery.card, card);
    const before = runs(world);
    assert.equal(world.queue()[way](delivery.id), true);
    assert.deepEqual(runs(world), before.map((run) => (run.startsWith(`${card} `) ? `${card} ${end}` : run)));
  });
}

test("a message that can't be cancelled has no card", async (context) => {
  const world = await started(context);
  assert.deepEqual(open(world).map(({ state, waysOut, card }) => [state, waysOut, card]), [["arrived", [], undefined]]);
});
