import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { ChosenModel, ConversationChange, ModelAndEffort, ModelOption, Models } from "../server/core/ports/models.ts";
import { createModelCommand } from "../server/core/team/model-command.ts";
import { modelWorld, opus, sonnet } from "./model-world.ts";

const options: readonly ModelOption[] = [opus, sonnet].map(({ model }) => ({ model, efforts: ["low", "high"], defaultEffort: "high" }));
const small: ModelAndEffort = { model: "small", effort: "none" };
const done = (from: ModelAndEffort | null = opus): ConversationChange => ({ kind: "changed", from });

// An agent that keeps the model in the conversation, as Droid does.
async function place(context: TestContext, isRead = true) {
  const state = { list: options as readonly ModelOption[] | null, known: isRead ? options : null, reads: 0, change: async (): Promise<ConversationChange> => done() };
  const changed: { readonly folder: string; readonly conversation: string; readonly to: ChosenModel; readonly live: number }[] = [];
  const terminals = { live: (): readonly unknown[] => [] };
  const models: Models = {
    get options() {
      return state.known;
    },
    read: async () => {
      state.reads += 1;
      await Promise.resolve();
      state.known = state.list ?? state.known;
      return state.list;
    },
    ask: async () => ({ kind: "accepted" }),
    changeIn: async (folder, conversation, to) => {
      changed.push({ folder, conversation, to, live: terminals.live().length });
      return state.change();
    },
  };
  const world = await modelWorld(context, models);
  terminals.live = () => world.terminals.live();
  await world.turnOn();
  world.files.add(`${world.folder}/ant conversation-1`);
  const choice = () => world.rows("select model, effort from bot where id = 1")[0];
  return { ...world, state, changed, choice };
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

test("a server that stopped in the middle of the change does it again, and opens one terminal", async (context) => {
  const world = await place(context);
  const { promise, resolve } = Promise.withResolvers<ConversationChange>();
  world.state.change = () => promise;
  world.ask(sonnet);
  const calls = async (most: number) => {
    for (let count = 0; count < 2000 && world.changed.length < most; count += 1) await new Promise((next) => setImmediate(next));
  };
  await calls(1);
  assert.deepEqual([world.changed.length, world.terminals.opened.length, world.rows("select state from model_change")], [1, 1, [["opening"]]]);
  world.state.change = async () => done(sonnet);
  world.current().stop();
  const started = world.start();
  await calls(2);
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

test("the list is read only when somebody asks for it, and never by the page or the timer", async (context) => {
  const world = await place(context, false);
  world.view();
  await world.restart();
  await world.pass(60_000);
  world.view();
  assert.equal(world.state.reads, 0);
  assert.deepEqual(await world.current().optionsOf(1), { kind: "options", options, present: null });
  world.state.list = null;
  assert.deepEqual([await world.current().optionsOf(1), world.state.reads], [{ kind: "modelsNotKnown" }, 2]);
  world.state.known = null;
  assert.equal(world.view().before, null);
});

test("a change before the list is read says so and reads it, for the next try", async (context) => {
  const world = await place(context, false);
  assert.deepEqual([world.ask(sonnet), world.state.reads], [{ kind: "modelsNotRead" }, 1]);
  await world.settle();
  assert.equal(world.ask({ model: "small", effort: "none" }).kind, "optionNotFound");
  assert.equal(world.ask(sonnet).kind, "saved");
});

test("a bot that asks before the list is read is told to try again", async (context) => {
  const world = await place(context, false);
  world.write("insert into permission (bot, name, given_ms) values (1, 'change models', 1)");
  const session = Number((world.rows("select id from session where ended_ms is null")[0] as readonly unknown[])[0]);
  const command = createModelCommand({ models: world.current(), team: "guild" });
  const seen = command(session, { kind: "showModels", bot: "bay" });
  assert.ok(seen?.kind === "models" && seen.text.includes("run this again in 10 seconds"));
  await world.settle();
  world.state.known = null;
  const refused = command(session, { kind: "changeModel", bot: "bay", ...sonnet, reason: "because", replacesUser: false });
  assert.deepEqual([refused?.kind === "refused" && refused.reason, world.state.reads], ["The app is reading the list of models of bay. Try again in 10 seconds. Nothing was changed.", 2]);
  await world.settle();
  const after = command(session, { kind: "showModels", bot: "bay" });
  assert.ok(after?.kind === "models" && after.text.includes("  claude-sonnet-5-6: low, high"));
});
