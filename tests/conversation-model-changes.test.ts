import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { formatAddress } from "../server/core/ports/address.ts";
import type { ChosenModel, ConversationChange, ModelAndEffort, ModelOption, Models } from "../server/core/ports/models.ts";
import { modelWorld, opus, sonnet } from "./model-world.ts";

const options: readonly ModelOption[] = [opus, sonnet].map(({ model }) => ({ model, efforts: ["low", "high"], defaultEffort: "high" }));
const small: ModelAndEffort = { model: "small", effort: "none" };
const done = (from: ModelAndEffort | null = opus): ConversationChange => ({ kind: "changed", from });

// An agent that keeps the model in the conversation, as Droid does.
async function place(context: TestContext) {
  let reads = 0;
  const state = { change: async (): Promise<ConversationChange> => done() };
  const changed: { readonly folder: string; readonly conversation: string; readonly to: ChosenModel; readonly live: number }[] = [];
  const terminals = { live: (): readonly unknown[] => [] };
  const waiting = new Set<{ readonly most: number; readonly resolve: () => void }>();
  const models: Models = {
    options,
    readOptions: async () => {
      reads += 1;
      return { kind: "read" };
    },
    ask: async () => ({ kind: "accepted" }),
    changeIn: async (folder, conversation, to) => {
      changed.push({ folder, conversation, to, live: terminals.live().length });
      waiting.forEach(({ most, resolve }) => changed.length >= most && resolve());
      return state.change();
    },
  };
  const world = await modelWorld(context, models);
  terminals.live = () => world.terminals.live();
  await world.turnOn();
  world.files.add(`${world.folder}/ant conversation-1`);
  const choice = () => world.rows("select model, effort from bot where id = 1")[0];
  // Before each call the server reads real files, so nobody knows how long it takes.
  const calls = async (most: number): Promise<void> => {
    if (changed.length < most) await new Promise<void>((resolve) => void waiting.add({ most, resolve }));
  };
  return { ...world, state, changed, calls, choice, reads: () => reads };
}

test("the model changes in the conversation after the terminal ended and before the next one opens", async (context) => {
  const world = await place(context);
  assert.equal(world.ask(sonnet).kind, "saved");
  await world.pass(2000);
  assert.deepEqual(world.changed, [{ folder: `${world.folder}/ant`, conversation: "conversation-1", to: sonnet, live: 0 }]);
  assert.deepEqual([world.terminals.closed, world.terminals.opened.length, world.terminals.live().length], [["t1"], 2, 1]);
  await world.ready();
  const { change, now, before } = world.view();
  assert.deepEqual([change?.kind === "done" && change.confirmation, change?.from, now, before], ["confirmed", opus, { kind: "willUse", ...sonnet }, { ...opus, change: 1 }]);
  world.terminals.finish(world.addressOf(), { reason: "exited", exitCode: null });
  await world.live().look(1);
  assert.deepEqual([world.terminals.opened.length, world.changed.length], [3, 1]);
});

test("a change that fails opens the bot with the model of before, and says why", async (context) => {
  const failures: readonly (readonly [() => Promise<ConversationChange>, unknown])[] = [
    [async () => ({ kind: "failed", reason: "noAnswer", words: null }), ["noAnswer", null]],
    [async () => ({ kind: "failed", reason: "agentError", words: "no such model" }), ["agentError", "no such model"]],
    [() => Promise.reject(new Error("SECRET")), ["agentError", null]],
  ];
  const world = await place(context);
  for (const [index, [change, expected]] of failures.entries()) {
    world.state.change = change;
    assert.equal(world.ask(sonnet).kind, "saved");
    await world.pass(3000);
    await world.ready();
    const { change: seen } = world.view();
    assert.deepEqual(seen?.kind === "failed" && [seen.reason, seen.words], expected);
    assert.deepEqual([world.changed.length, world.terminals.opened.length, world.terminals.live().length, world.choice(), world.team().sessions.bot(1)?.isOn], [index + 1, index + 2, 1, [null, null], true]);
  }
});

test("a bot that doesn't open with the new model gets the one of before in its conversation, once", async (context) => {
  const world = await place(context);
  world.ask(sonnet);
  await world.pass(2000);
  world.terminals.finish(world.addressOf(), { reason: "exited", exitCode: 1 });
  await world.live().look(1);
  await world.ready();
  const { change } = world.view();
  assert.deepEqual([change?.kind === "failed" && change.reason, world.changed.map(({ to }) => to), world.terminals.live().length], ["notOpened", [sonnet, opus], 1]);
  world.terminals.finish(world.addressOf(), { reason: "exited", exitCode: 1 });
  await world.live().look(1);
  assert.deepEqual([world.changed.length, world.terminals.live().length], [2, 1]);
});

test("another agent that appears in the folder during the change stops the opening, and the change goes on after it leaves", async (context) => {
  const world = await place(context);
  const other = () => formatAddress(world.terminals.add({ directory: `${world.folder}/ant`, command: ["droid", "x"] }).session.address);
  const places: string[] = [];
  const appears = async () => (places.push(other()), done());
  const seen = () => [world.changed.map(({ to }) => to), world.terminals.opened.length, world.live().stateOf(1, null)];
  const stuck = () => ({ kind: "stuck", problem: { kind: "agentInFolder", address: places.at(-1) } });
  world.state.change = appears;
  world.ask(sonnet);
  await world.pass(2000);
  assert.deepEqual([seen(), world.view().change?.kind], [[[sonnet], 1, stuck()], "changing"]);
  world.state.change = async () => done();
  world.terminals.finish(places[0] ?? "", { reason: "exited", exitCode: null });
  await world.live().look(1);
  assert.deepEqual(seen().slice(0, 2), [[sonnet, sonnet], 2]);
  // The new terminal ends at once, so the conversation gets the model of before.
  world.state.change = appears;
  world.terminals.finish(world.addressOf(), { reason: "exited", exitCode: 1 });
  await world.live().look(1);
  assert.deepEqual(seen(), [[sonnet, sonnet, opus], 2, stuck()]);
  world.state.change = async () => done();
  world.terminals.finish(places[1] ?? "", { reason: "exited", exitCode: null });
  await world.live().look(1);
  assert.deepEqual([seen().slice(0, 2), world.choice()], [[[sonnet, sonnet, opus, opus], 3], [null, null]]);
});

test("a server that stopped in the middle of the change does it again, and opens one terminal", { timeout: 60_000 }, async (context) => {
  const world = await place(context);
  const { promise, resolve } = Promise.withResolvers<ConversationChange>();
  world.state.change = () => promise;
  world.ask(sonnet);
  await world.calls(1);
  assert.deepEqual([world.changed.length, world.terminals.opened.length, world.rows("select state from model_change")], [1, 1, [["opening"]]]);
  world.state.change = async () => done(sonnet);
  world.current().stop();
  const started = world.start();
  await world.calls(2);
  // Its database is closed, as after the end of a process.
  resolve(done());
  await started;
  await world.pass(2000);
  assert.deepEqual([world.changed.map(({ to }) => to), world.terminals.opened.length], [[sonnet, sonnet], 2]);
  // The second time, the conversation already has the new model, which isn't the one of before.
  assert.deepEqual(world.rows("select from_model from model_change"), [[null]]);
});

test("a bot that is off changes when it is turned on, before its terminal opens", async (context) => {
  const world = await place(context);
  await world.current().turnOff(1);
  await world.settle();
  world.ask(sonnet);
  await world.pass(2000);
  assert.deepEqual([world.changed.length, world.view().change?.kind], [0, "waiting"]);
  world.state.change = async () => ({ kind: "failed", reason: "agentError", words: null });
  assert.equal((await world.current().turnOn(1)).kind, "turnedOn");
  assert.deepEqual([world.changed.map(({ live }) => live), world.terminals.live().length, world.view().change?.kind, world.choice()], [[0], 1, "failed", [null, null]]);
});

test("a conversation that has no message yet begins again with the model, and nothing is changed in it", async (context) => {
  const world = await place(context);
  world.files.clear();
  world.ask(sonnet);
  await world.pass(2000);
  await world.ready();
  assert.deepEqual([world.changed, world.terminals.opened.length, world.view().change?.kind, world.choice()], [[], 2, "done", [sonnet.model, sonnet.effort]]);
});

test("the model of before that the agent says is saved only when the app didn't know it", async (context) => {
  const world = await place(context);
  world.state.change = async () => done(small);
  world.uses(opus);
  world.ask(sonnet);
  await world.pass(2000);
  await world.ready();
  assert.deepEqual(world.view().change?.from, opus);
});

test("the change waits while the app doesn't know the work in the background, unless the user accepts it", async (context) => {
  const world = await place(context);
  world.seen.background = { kind: "notKnown" };
  world.ask(sonnet);
  await world.pass(5000);
  const { change } = world.view();
  assert.deepEqual([change?.kind === "waiting" && change.waitsFor, world.changed.length], ["backgroundNotKnown", 0]);
  world.ask(sonnet, { kind: "stopNotKnown" });
  await world.pass(2000);
  await world.ready();
  assert.equal(world.view().change?.kind, "done");
  assert.deepEqual(world.current().undo(2, randomUUID()), { kind: "wouldStopWork" });
});

test("the page and the timer never read the list", async (context) => {
  const world = await place(context);
  world.view();
  await world.restart();
  await world.pass(60_000);
  world.view();
  assert.equal(world.reads(), 0);
  assert.deepEqual([await world.current().readOptions(1), world.reads()], [{ kind: "read" }, 1]);
});
