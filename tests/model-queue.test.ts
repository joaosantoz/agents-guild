import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { claudeModels } from "../server/adapters/claude/models.ts";
import type { AcceptedWorks, QuestionAnswer } from "../server/core/ports/models.ts";
import type { Delivery } from "../server/core/ports/deliveries.ts";
import type { BackgroundView } from "../server/core/team/background.ts";
import { modelHoldOf } from "../server/core/team/model-hold.ts";
import { createModelChanges, type ModelChanges } from "../server/core/team/model-changes.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";
import { sonnet, wait } from "./model-world.ts";

const texts = ["one", "two", "three", "four", "five"] as const;

async function busyBot(context: TestContext) {
  const place = await deliveringWorld(context, ["ant"]);
  const answers: { of: () => Promise<QuestionAnswer> } = { of: async () => ({ kind: "accepted" }) };
  const blind = { isSet: false };
  let changes: ModelChanges | null = null;
  const errors: unknown[] = [];

  function follow(): void {
    changes = createModelChanges({
      models: place.team().models, sessions: place.team().sessions, live: place.sessions(), terminals: place.terminals, listed: () => (blind.isSet ? [] : place.terminals.live()), boxOf: (session) => place.boxes.of(session), now: () => place.clock.now, after: place.after,
      programs: new Map([["claude", { agent: { name: "claude" } as never, conversations: {} as never, models: { options: claudeModels, ask: () => answers.of() } }]]),
      background: { viewOf: (bot) => { const keys = place.works.running.get(bot) ?? []; return { kind: "known", total: keys.length, works: [], keys }; }, isAtRest: () => false, lookForRest: async () => false, lookNow: async () => undefined },
      onChange: () => undefined, onSettled: (bot) => place.loop().look(bot), onError: (_bot, error) => void errors.push(error),
    });
    changes.start();
  }

  const sent = () => place.terminals.sent.map(({ text }) => ["first", ...texts].find((one) => text.includes(`\n${one}`) || text.startsWith(one) || text.includes(one)) ?? text);
  const endTurn = async () => {
    place.tell(1, { kind: "reply", text: "done" }, complete);
    place.status(1, "idle");
    await place.look(1);
  };
  const states = () => place.rows("select state from model_change order by id").flat();
  const reason = () => place.queue().view().bots[0]?.deliveries.find(({ state }) => state === "waiting")?.waitsBecause ?? null;
  const ask = async (accepts: AcceptedWorks = wait) => {
    assert.equal((changes ?? assert.fail()).change(1, { request: randomUUID(), to: sonnet, accepts }).kind, "saved");
    await place.settle();
  };
  follow();
  place.fromUser("first", 1);
  await place.look(1);
  place.receives(1);
  await place.look(1);
  texts.forEach((text) => place.fromUser(text, 1));
  context.after(() => changes?.stop());
  return { ...place, answers, blind, errors, follow, sent, endTurn, states, reason, ask, changes: () => changes ?? assert.fail() };
}

type Place = Awaited<ReturnType<typeof busyBot>>;

// The bot receives what was sent last, answers it and stops.
async function answersNext(place: Place): Promise<void> {
  place.receives(1);
  await place.look(1);
  await place.endTurn();
  await place.advance(3000);
}

async function answersAll(place: Place, count: number): Promise<void> {
  for (let left = count; left > 0; left -= 1) await answersNext(place);
}

async function opensAgain(place: Place): Promise<void> {
  await place.advance(3000);
  place.status(1, "idle");
  await place.advance(3000);
}

const heldReason = "modelChange";
const untilHoldEnds = ({ rows, clock }: Place): number => Number((rows("select max(ended_ms) from delivery")[0] as readonly unknown[])[0]) + 30_000 - clock.now;

test("the change goes at the end of the present turn, before the 5 messages of the queue, which arrive once and in order", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  await place.endTurn();
  await opensAgain(place);
  assert.deepEqual(place.states(), ["done"]);
  assert.equal(place.terminals.closed.length, 1);
  await answersAll(place, texts.length);
  assert.deepEqual(place.sent(), ["first", ...texts]);
  assert.deepEqual(place.errors, []);
});

test("while the change waits for its first step, nothing is sent for 30 s, and the next end of a turn tries again", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.blind.isSet = true;
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.sent(), place.states(), place.reason()?.kind], [["first"], ["waiting"], heldReason]);
  await place.advance(untilHoldEnds(place) - 1);
  assert.deepEqual(place.sent(), ["first"]);
  await place.advance(1);
  assert.deepEqual([place.sent(), place.states()], [["first", "one"], ["waiting"]]);
  await answersNext(place);
  assert.deepEqual([place.sent(), place.reason()?.kind], [["first", "one"], heldReason]);
  place.blind.isSet = false;
  await opensAgain(place);
  assert.deepEqual([place.sent(), place.states()], [["first", "one", "two"], ["done"]]);
});

test("a cancel lets the queue go on at once", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.blind.isSet = true;
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual(place.sent(), ["first"]);
  assert.equal(place.changes().cancel(1), "cancelled");
  await place.settle();
  assert.deepEqual([place.sent(), place.states()], [["first", "one"], ["cancelled"]]);
});

test("a change that ends without a word to the queue holds it for one more second at most", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.blind.isSet = true;
  await place.endTurn();
  await place.advance(3000);
  place.write("update model_change set state = 'cancelled', ended_ms = 1");
  await place.advance(1000);
  assert.deepEqual(place.sent(), ["first", "one"]);
});

for (const answer of [{ kind: "refused", words: "no" }, { kind: "failed", reason: "noAnswer", words: null }] as const) test(`a change that is ${answer.kind} lets the queue go on`, async (context) => {
  const place = await busyBot(context);
  place.answers.of = async () => answer;
  await place.ask();
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.sent(), place.states(), place.terminals.closed], [["first", "one"], [answer.kind], []]);
});

test("while the model is asked, the page says why the messages wait", async (context) => {
  const place = await busyBot(context);
  const question = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => question.promise;
  await place.ask();
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.states(), place.sent(), place.reason()], [["asking"], ["first"], { kind: heldReason, untilMilliseconds: null }]);
  question.resolve({ kind: "accepted" });
  await opensAgain(place);
  assert.deepEqual([place.states(), place.sent()], [["done"], ["first", "one"]]);
});

test("a command in the background goes on holding the change, and never the queue", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.works.running.set(1, ["server"]);
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.sent(), place.states()], [["first", "one"], ["waiting"]]);
});

test("a command that began in this turn is seen before the queue is held", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.blind.isSet = true;
  place.works.look = (bot) => void place.works.running.set(bot, ["server"]);
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual(place.sent(), ["first", "one"]);
});

test("a command that the user accepted to stop doesn't hold the change, so the queue waits for it", async (context) => {
  const place = await busyBot(context);
  place.works.running.set(1, ["server"]);
  await place.ask({ kind: "stop", keys: ["server"] });
  await place.endTurn();
  await opensAgain(place);
  assert.deepEqual([place.states(), place.sent()], [["done"], ["first", "one"]]);
});

test("an open question holds the change, and the message says the question and not the change", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  await place.endTurn();
  place.status(1, "blocked");
  await place.advance(5000);
  assert.deepEqual([place.states(), place.terminals.closed], [["waiting"], []]);
  assert.notEqual(place.reason()?.kind, heldReason);
});

test("text in the box holds the change, and the message says the box and not the change", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.typed.add(place.terminalOf(1));
  await place.endTurn();
  await place.advance(5000);
  assert.deepEqual([place.states(), place.sent(), place.reason()?.kind], [["waiting"], ["first"], "boxMayHaveText"]);
});

test("after a Stop, the message of the user releases the box, and the change goes at the end of its turn", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.team().sessions.saveBox(place.terminals.live()[0]?.session ?? assert.fail(), "stopped");
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.sent(), place.states()], [["first", "one"], ["waiting"]]);
  await answersNext(place);
  await opensAgain(place);
  assert.deepEqual([place.sent(), place.states()], [["first", "one", "two"], ["done"]]);
});

test("a server that starts again keeps the 30 s of before, and then the queue goes on", async (context) => {
  const place = await busyBot(context);
  await place.ask();
  place.blind.isSet = true;
  await place.endTurn();
  await place.advance(3000);
  await restart(place);
  await place.advance(untilHoldEnds(place) - 1);
  assert.deepEqual([place.sent(), place.reason()?.kind], [["first"], heldReason]);
  await place.advance(1);
  assert.deepEqual([place.sent(), place.states()], [["first", "one"], ["waiting"]]);
});

for (const step of ["asking", "closing", "opening"] as const) test(`a server that stopped in the step ${step} makes the change and then sends each message once`, async (context) => {
  const place = await busyBot(context);
  place.answers.of = () => new Promise(() => undefined);
  await place.ask();
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual(place.states(), ["asking"]);
  if (step !== "asking") place.write("update model_change set state = 'closing', closes = 1");
  if (step === "opening") {
    await place.terminals.close(place.terminals.live()[0]?.session.address ?? assert.fail());
    place.write("update session set ended_ms = 1 where id = 1");
    place.write("update model_change set state = 'opening'");
  }
  place.answers.of = async () => ({ kind: "accepted" });
  await restart(place);
  await opensAgain(place);
  await opensAgain(place);
  assert.deepEqual([place.states(), place.sent()], [["done"], ["first", "one"]]);
  await answersAll(place, texts.length - 1);
  assert.deepEqual(place.sent(), ["first", ...texts]);
});

test("with the choice of the project on, a message still enters the present turn, and the next one waits for the change", async (context) => {
  const place = await busyBot(context);
  place.team().store.setSendsDuringWork(1, true);
  await place.ask();
  await place.look(1);
  assert.deepEqual([place.sent(), place.terminals.sent.at(-1)?.onlyIfWorking], [["first", "one"], true]);
  place.tell(1, { kind: "received", text: place.terminals.sent.at(-1)?.text ?? "", enteredTurn: true });
  await place.endTurn();
  await place.advance(3000);
  assert.deepEqual([place.sent(), place.states().includes("waiting")], [["first", "one"], false]);
  await opensAgain(place);
  assert.deepEqual([place.sent(), place.states()], [["first", "one", "two"], ["done"]]);
});

const works = (total: number): BackgroundView => ({ kind: "known", total, works: [], keys: Array.from({ length: total }, (_, index) => `work ${index}`) });
const asked = { kind: "waiting", accepts: wait, askedAtMilliseconds: 100 } as const;
const stopped = { modelChange: asked, open: null, lastTurns: [{ hasFailed: false, endedAtMilliseconds: 500 }] };

const holds = (line: Parameters<typeof modelHoldOf>[0], seen: Parameters<typeof modelHoldOf>[1]) => modelHoldOf(line, seen, 1000) !== null;

test("the 30 s count from the request, the last turn of the queue or the last stop of the agent, whichever is later", () => {
  const until = (line: Partial<typeof stopped>, stoppedSinceMilliseconds: number | null = null) => modelHoldOf({ ...stopped, ...line }, { background: works(0), stoppedSinceMilliseconds }, 1000)?.untilMilliseconds;
  assert.equal(until({}), 30_500);
  assert.equal(until({ lastTurns: [] }), 30_100);
  assert.equal(until({}, 800), 30_800);
  assert.equal(until({}, 9_000_000), 30_500, "the clock of another machine is ahead");
  assert.equal(modelHoldOf(stopped, { background: works(0) }, 30_500), null);
});

test("the queue is held only by a change that could go now", () => {
  assert.equal(holds({ ...stopped, modelChange: null }, { background: works(0) }), false);
  assert.equal(holds(stopped, { background: works(1) }), false);
  assert.equal(holds(stopped, { background: { kind: "notKnown" } }), false);
  assert.equal(holds(stopped, {}), false);
  assert.equal(holds(stopped, { background: { kind: "notKnown", whenStopped: true } }), true, "it is known in a moment");
  assert.equal(holds({ ...stopped, open: {} as Delivery }, { background: works(0) }), false);
  assert.equal(holds({ ...stopped, modelChange: { kind: "changing" } }, {}), true);
});

async function restart(place: Place): Promise<void> {
  place.changes().stop();
  await place.stop();
  await place.start();
  place.follow();
  await place.lookAtAll();
}
