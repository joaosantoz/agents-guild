import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { claudeModels } from "../server/adapters/claude/models.ts";
import { formatAddress } from "../server/core/ports/address.ts";
import type { AcceptedWorks, ChosenModel, QuestionAnswer } from "../server/core/ports/models.ts";
import type { ReportedStatus } from "../server/core/ports/terminals.ts";
import type { BackgroundView } from "../server/core/team/background.ts";
import { createModelChanges, type ModelChanges } from "../server/core/team/model-changes.ts";
import type { Sessions } from "../server/core/team/sessions.ts";
import { chooseDelivery } from "../server/core/team/queue.ts";
import { world } from "./team-world.ts";

const opus: ChosenModel = { model: "claude-opus-5-6", effort: "high" };
const sonnet: ChosenModel = { model: "claude-sonnet-5-6", effort: "low" };
const haiku: ChosenModel = { model: "claude-haiku-5-5", effort: "medium" };
const nothing: BackgroundView = { kind: "known", total: 0, works: [], keys: [] };
const running = (...keys: readonly string[]): BackgroundView => ({ kind: "known", total: keys.length, works: [], keys });
const wait: AcceptedWorks = { kind: "wait" };
const optionsIn = (command: readonly string[] = []) => command.slice(3);
const asOptions = ({ model, effort }: ChosenModel) => ["--model", model, "--effort", effort];

async function modelWorld(context: TestContext) {
  const place = await world(context);
  const { terminals, clock } = place;
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  const box = { wasStopped: false, hasTypedText: false, uses: 0 };
  const seen = { background: nothing, isAtRest: false, during: (): void => undefined };
  const asked: ChosenModel[] = [];
  const settled: number[] = [];
  const errors: unknown[] = [];
  const listing = { isEmpty: false };
  const answers: { of: (choice: ChosenModel) => Promise<QuestionAnswer> } = { of: async () => ({ kind: "accepted" }) };
  // Opening a terminal reads real files, so a fixed number of rounds isn't enough on a slow computer.
  const works = new Set<Promise<unknown>>();
  const followed = <Values extends readonly unknown[], Value>(action: (...values: Values) => Promise<Value>) => (...values: Values): Promise<Value> => {
    const work = action(...values);
    works.add(work);
    void work.catch(() => undefined).then(() => works.delete(work));
    return work;
  };
  const settle = async (rounds = 20): Promise<void> => {
    for (let count = 0; count < rounds; count += 1) await new Promise((resolve) => setImmediate(resolve));
    if (!works.size) return;
    await Promise.allSettled(works);
    return settle(rounds);
  };
  let changes: ModelChanges | null = null;
  let live: Sessions | null = null;
  let team: Awaited<ReturnType<typeof place.open>>["team"] | null = null;

  async function start(): Promise<void> {
    const opened = await place.open();
    team = opened.team;
    live = opened.sessions;
    changes = createModelChanges({
      models: opened.team.models, sessions: opened.team.sessions, live: { ...opened.sessions, look: followed(opened.sessions.look), turnOn: followed(opened.sessions.turnOn), closeOfChange: followed(opened.sessions.closeOfChange) }, terminals, listed: () => (listing.isEmpty ? [] : terminals.live()), boxOf: () => ({ ...box }), now: () => clock.now,
      programs: new Map([["claude", { agent: { name: "claude" } as never, conversations: {} as never, models: { options: claudeModels, ask: async (choice) => {
        asked.push(choice);
        return answers.of(choice);
      } } }]]),
      background: { viewOf: () => seen.background, isAtRest: () => seen.isAtRest, lookForRest: async () => seen.isAtRest, lookNow: async () => seen.during() },
      after: (milliseconds, run) => {
        const timer = { at: clock.now + milliseconds, run };
        timers.add(timer);
        return () => void timers.delete(timer);
      },
      onChange: () => undefined, onSettled: (bot) => void settled.push(bot), onError: (_bot, error) => void errors.push(error),
    });
    changes.start();
    await settle();
  }

  const restart = async () => {
    changes?.stop();
    timers.clear();
    await start();
  };
  const current = () => changes ?? assert.fail();
  const addressOf = () => String((place.rows("select address from session where bot = 1 and ended_ms is null")[0] as readonly unknown[] | undefined)?.[0] ?? assert.fail("the bot has no terminal"));
  const status = (state: ReportedStatus["state"], blockedKind: string | null = null) => terminals.change(addressOf(), { turn: state === "idle" ? 0 : 1, status: { state, program: "claude-code", blockedKind, message: null }, statusChangedAtMilliseconds: clock.now });
  const pass = async (milliseconds = 1000) => {
    const end = clock.now + milliseconds;
    for (;;) {
      const next = [...timers].filter(({ at }) => at <= end).toSorted((one, other) => one.at - other.at)[0];
      if (!next) break;
      clock.now = Math.max(clock.now, next.at);
      timers.delete(next);
      next.run();
      await settle();
    }
    clock.now = end;
    await settle();
  };
  const uses = (choice: ChosenModel) => place.write(`update session set used_model = '${choice.model}', used_effort = '${choice.effort}' where ended_ms is null and bot = 1`);
  const ask = (to: ChosenModel, accepts: AcceptedWorks = wait, request: string = randomUUID()) => current().change(1, { request, to, accepts });
  const view = () => current().viewOf(1) ?? assert.fail();
  const turnOn = async () => {
    await current().turnOn(1);
    status("idle");
  };
  const ready = async () => {
    status("idle");
    await pass();
  };
  await start();
  return { ...place, settle, listing, box, seen, asked, settled, errors, answers, start, restart, current, live: () => live ?? assert.fail(), team: () => team ?? assert.fail(), addressOf, status, pass, uses, ask, view, turnOn, ready };
}

async function working(context: TestContext, used: ChosenModel = opus) {
  const place = await modelWorld(context);
  await place.turnOn();
  place.uses(used);
  place.files.add(`${place.folder}/ant conversation-1`);
  return place;
}

const claimIn = (place: Awaited<ReturnType<typeof working>>) => {
  const { id } = place.team().sessions.bot(1)?.session ?? { id: 0 };
  return place.team().queue.claim(1, (line) => chooseDelivery(line, { session: id, isReady: true, hasTypedText: false, terminal: null, status: "idle" }, randomUUID().slice(0, 8), place.clock.now), place.clock.now);
};

test("a free bot returns in the same conversation with the new model, and the choice stays after a restart", async (context) => {
  const place = await working(context);
  assert.deepEqual(place.view().now, { kind: "answered", ...opus });
  assert.deepEqual(place.ask(sonnet), { kind: "saved", change: 1 });
  await place.settle();
  assert.deepEqual(place.asked, [sonnet]);
  assert.deepEqual(place.terminals.closed, ["t1"]);
  await place.pass();
  assert.deepEqual(place.terminals.opened.at(-1)?.command, ["claude", "--resume", "conversation-1", ...asOptions(sonnet)]);
  assert.equal(place.view().change?.kind, "changing");
  await place.ready();
  const { change, now, before } = place.view();
  assert.deepEqual([change?.kind === "done" && change.confirmation, now, before], ["nextAnswer", { kind: "willUse", ...sonnet }, { ...opus, change: 1 }]);
  place.uses(sonnet);
  const later = place.view();
  assert.deepEqual([later.change?.kind === "done" && later.change.confirmation, later.now, later.chosen], ["confirmed", { kind: "answered", ...sonnet }, null]);
  place.terminals.finish(place.addressOf(), { reason: "exited", exitCode: null });
  await place.restart();
  await place.live().look(1);
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
});

test("undo returns to the one before, and its undo goes back again", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  place.uses(sonnet);
  assert.deepEqual(place.current().undo(1, randomUUID()), { kind: "saved", change: 2 });
  await place.pass(2000);
  await place.ready();
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(opus));
  assert.deepEqual(place.view().before, { ...sonnet, change: 2 });
  assert.deepEqual(place.current().undo(1, randomUUID()), { kind: "changeReplaced" });
});

test("undo while another change waits takes its place", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  place.uses(sonnet);
  place.status("working");
  assert.deepEqual(place.ask(haiku), { kind: "saved", change: 2 });
  assert.deepEqual(place.view().before, { ...opus, change: 1 });
  assert.deepEqual(place.current().undo(2, randomUUID()), { kind: "changeReplaced" });
  assert.deepEqual(place.current().undo(1, randomUUID()), { kind: "saved", change: 3 });
  assert.deepEqual([place.view().change?.id, place.view().change?.to], [3, opus]);
  assert.deepEqual(place.rows("select id, state from model_change"), [[1, "done"], [2, "cancelled"], [3, "waiting"]]);
});

test("there is no undo for a model that isn't in the list, or that wasn't known", async (context) => {
  const place = await working(context, { model: "claude-opus-4-6", effort: "high" });
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  assert.equal(place.view().before, null);
  assert.deepEqual(place.current().undo(1, randomUUID()), { kind: "changeReplaced" });
});

test("a change in the middle of a turn waits for its end, and can be cancelled", async (context) => {
  const place = await working(context);
  place.status("working");
  place.ask(sonnet);
  await place.pass(60_000);
  const { change } = place.view();
  assert.deepEqual([change?.kind === "waiting" && change.waitsFor, place.asked, place.terminals.closed], ["turn", [], []]);
  assert.equal(place.current().cancel(1), "cancelled");
  place.status("idle");
  await place.pass(5000);
  assert.deepEqual([place.view().change, place.asked, place.terminals.closed], [null, [], []]);
  assert.equal(place.current().cancel(1), "replaced");
  place.ask(sonnet);
  await place.pass(2000);
  assert.deepEqual(place.terminals.closed, ["t1"]);
});

test("each thing that holds the change has its reason", async (context) => {
  const place = await working(context);
  place.status("working");
  place.ask(sonnet);
  const reason = () => {
    const { change } = place.view();
    return change?.kind === "waiting" ? change.waitsFor : change?.kind;
  };
  place.status("blocked", "permission");
  assert.equal(reason(), "permission");
  place.status("blocked", "question");
  assert.equal(reason(), "question");
  place.status("unknown");
  assert.equal(reason(), "notKnownIfWorking");
  place.status("idle");
  place.box.hasTypedText = true;
  assert.equal(reason(), "textInBox");
  place.box.hasTypedText = false;
  place.box.wasStopped = true;
  assert.equal(reason(), "textInBox");
  place.box.wasStopped = false;
  place.write("update session set held = 'typed text' where ended_ms is null");
  assert.equal(reason(), "textInBox");
  place.write("update session set held = 'unconfirmed message' where ended_ms is null");
  assert.equal(reason(), "messageInDoubt");
  place.write("update session set held = null where ended_ms is null");
  place.seen.background = running("a");
  assert.equal(reason(), "background");
  place.seen.background = { kind: "notKnown" };
  assert.equal(reason(), "backgroundNotKnown");
  assert.deepEqual([place.asked, place.terminals.closed], [[], []]);
});

test("a delivery that is open holds the change", async (context) => {
  const place = await working(context);
  place.team().queue.saveUserMessage({ project: 1, to: [1], text: "hello" }, place.clock.now);
  assert.ok(claimIn(place));
  place.ask(sonnet);
  await place.pass(5000);
  const { change } = place.view();
  assert.deepEqual([change?.kind === "waiting" && change.waitsFor, place.terminals.closed], ["turn", []]);
});

test("a work that the user didn't see holds the change, and one that the user accepted stops", async (context) => {
  const place = await working(context);
  place.status("working");
  place.seen.isAtRest = true;
  place.seen.background = running("a", "b");
  assert.deepEqual(place.ask(sonnet, { kind: "stop", keys: ["a"] }), { kind: "worksChanged" });
  assert.deepEqual(place.ask(sonnet, { kind: "stopNotKnown" }), { kind: "worksChanged" });
  place.ask(sonnet, wait);
  await place.pass(5000);
  assert.deepEqual(place.terminals.closed, []);
  place.status("blocked");
  place.ask(sonnet, { kind: "stop", keys: ["a", "b"] });
  place.seen.background = running("b", "c");
  place.status("working");
  await place.pass(5000);
  assert.deepEqual(place.terminals.closed, []);
  place.seen.background = running("b");
  await place.pass(2000);
  assert.deepEqual(place.terminals.closed, ["t1"]);
});

test("undo never stops a work without its name on the page", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  for (const background of [running("a"), { kind: "notKnown" } as const]) {
    place.seen.background = background;
    assert.deepEqual(place.current().undo(1, randomUUID()), { kind: "wouldStopWork" });
  }
});

for (const answer of [{ kind: "refused", words: "no access" }, { kind: "failed", reason: "limitReached", words: "limit" }] as const) {
  test(`a model that is ${answer.kind} leaves the bot open with the one before`, async (context) => {
    const place = await working(context);
    place.answers.of = async () => answer;
    place.ask(sonnet);
    await place.pass(5000);
    const { change, now, before } = place.view();
    assert.equal(change?.kind, answer.kind);
    assert.equal((change?.kind === "refused" || change?.kind === "failed") && change.words, answer.words);
    assert.deepEqual([now, before, place.terminals.closed, place.settled], [{ kind: "answered", ...opus }, null, [], [1]]);
    assert.deepEqual(place.rows("select model from bot where id = 1"), [[null]]);
  });
}

test("everything is read again after the question, and the good answer is kept", async (context) => {
  const place = await working(context);
  for (const change of [() => place.status("working"), () => void (place.box.uses += 1), () => void (place.box.hasTypedText = true), () => void (place.seen.background = running("a")), () => place.status("blocked")]) {
    place.answers.of = async () => {
      change();
      return { kind: "accepted" };
    };
    place.ask(sonnet);
    await place.settle();
    assert.deepEqual([place.terminals.closed, place.view().change?.kind], [[], "waiting"]);
    place.current().cancel(place.view().change?.id ?? 0);
    place.status("idle");
    Object.assign(place.box, { hasTypedText: false });
    place.seen.background = nothing;
    await place.pass(3000);
  }
  const questions = place.asked.length;
  place.answers.of = async () => {
    place.status("working");
    return { kind: "accepted" };
  };
  place.ask(sonnet);
  await place.settle();
  place.status("idle");
  await place.pass(2000);
  assert.deepEqual([place.asked.length, place.terminals.closed], [questions + 1, ["t1"]]);
});

test("nothing is sent from the question until the bot is open again, and the message goes once", async (context) => {
  const place = await working(context);
  const question = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => question.promise;
  place.ask(sonnet);
  await place.settle();
  place.team().queue.saveUserMessage({ project: 1, to: [1], text: "hello" }, place.clock.now);
  assert.equal(claimIn(place), null);
  question.resolve({ kind: "accepted" });
  await place.settle();
  await place.pass();
  assert.equal(claimIn(place), null);
  await place.ready();
  assert.ok(claimIn(place));
  assert.equal(claimIn(place), null);
  assert.deepEqual(place.settled, [1]);
});

test("a message that was claimed after the reading keeps the terminal open", async (context) => {
  const place = await working(context);
  place.team().queue.saveUserMessage({ project: 1, to: [1], text: "hello" }, place.clock.now);
  place.box.uses = 1;
  place.ask(sonnet);
  assert.ok(claimIn(place));
  await place.pass(5000);
  assert.deepEqual(place.terminals.closed, []);
});

test("the server stops during the question: the change waits again and the bot never stopped", async (context) => {
  const place = await working(context);
  place.answers.of = () => new Promise(() => undefined);
  place.ask(sonnet);
  await place.settle();
  assert.deepEqual(place.rows("select state from model_change"), [["asking"]]);
  place.answers.of = async () => ({ kind: "accepted" });
  await place.restart();
  assert.deepEqual(place.terminals.closed, []);
  await place.pass(2000);
  assert.deepEqual(place.terminals.closed, ["t1"]);
});

for (const isKilled of [false, true]) {
  test(`the server stops ${isKilled ? "after" : "before"} the terminal was closed: the bot stays on and opens with the new model`, async (context) => {
    const place = await working(context);
    place.write(`insert into model_change (bot, request, model, effort, accepts, state, closes, asked_ms, step_ms) values (1, '${randomUUID()}', '${sonnet.model}', '${sonnet.effort}', 'wait', 'closing', 1, ${place.clock.now}, ${place.clock.now})`);
    if (isKilled) place.terminals.finish("t1", { reason: "killed", exitCode: null });
    await place.restart();
    await place.pass(2000);
    assert.deepEqual(place.rows("select is_on, off_reason from bot where id = 1"), [[1, null]]);
    assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
    assert.equal(place.terminals.live().length, 1);
  });
}

test("the server stops after the bot opened: the next one finds the same terminal and ends the change", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.restart();
  await place.ready();
  assert.deepEqual([place.view().change?.kind, place.terminals.opened.length, place.terminals.live().length], ["done", 2, 1]);
});

test("a new terminal that ends at once gives the bot back with the model before", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  place.terminals.finish(place.addressOf(), { reason: "exited", exitCode: 0 });
  await place.live().look(1);
  await place.live().look(1);
  const { change } = place.view();
  assert.deepEqual([change?.kind === "failed" && change.reason, optionsIn(place.terminals.opened.at(-1)?.command)], ["notOpened", []]);
  assert.deepEqual(place.rows("select is_on, model from bot where id = 1"), [[1, null]]);
});

test("a new terminal that never gets ready is closed after 90 seconds, and the bot returns with the model before", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.pass(87_000);
  assert.equal(place.view().change?.kind, "changing");
  await place.pass(5000);
  await place.live().look(1);
  assert.equal(place.view().change?.kind, "failed");
  assert.deepEqual([place.terminals.closed, optionsIn(place.terminals.opened.at(-1)?.command)], [["t1", "t2"], []]);
  assert.deepEqual(place.rows("select is_on from bot where id = 1"), [[1]]);
});

test("a terminal that doesn't close ends the change after 30 seconds, and the buttons return", async (context) => {
  const place = await working(context);
  place.terminals.ignoresClose = true;
  place.ask(sonnet);
  await place.pass(2000);
  assert.deepEqual([await place.current().turnOff(1), await place.current().turnOn(1), await place.current().remove(1)], ["modelChanging", { kind: "modelChanging" }, "modelChanging"]);
  await place.pass(31_000);
  const { change } = place.view();
  assert.deepEqual([change?.kind === "failed" && change.reason, place.rows("select model from bot where id = 1")], ["notClosed", [[null]]]);
});

test("the openings of a change don't turn the bot off", async (context) => {
  const place = await working(context);
  for (const choice of [sonnet, opus, haiku, sonnet, opus]) {
    place.ask(choice);
    await place.pass(2000);
    await place.ready();
    assert.equal(place.view().change?.kind, "done");
  }
  for (let count = 0; count < 2; count += 1) {
    place.terminals.finish(place.addressOf(), { reason: "exited", exitCode: null });
    await place.live().look(1);
  }
  assert.deepEqual(place.rows("select is_on, off_reason from bot where id = 1"), [[1, null]]);
});

test("a bot that is off begins with the choice, and one that is refused opens with the model before", async (context) => {
  const place = await modelWorld(context);
  assert.equal(place.view().case.kind, "off");
  place.ask(sonnet);
  await place.pass(5000);
  const { change } = place.view();
  assert.deepEqual([change?.kind === "waiting" && change.waitsFor, place.asked], ["start", []]);
  place.answers.of = async () => ({ kind: "refused", words: null });
  await place.turnOn();
  assert.deepEqual([place.view().change?.kind, optionsIn(place.terminals.opened.at(-1)?.command)], ["refused", []]);
  await place.current().turnOff(1);
  place.answers.of = async () => ({ kind: "accepted" });
  place.ask(sonnet);
  await place.turnOn();
  await place.pass();
  assert.deepEqual([place.view().change?.kind, optionsIn(place.terminals.opened.at(-1)?.command)], ["done", asOptions(sonnet)]);
});

test("a waiting change of model doesn't open a bot that needs a choice, and goes on waiting", async (context) => {
  const place = await modelWorld(context);
  place.old.ids = ["one"];
  place.ask(sonnet);
  await place.pass(5000);
  assert.deepEqual(await place.current().turnOn(1), { kind: "conversationNotChosen" });
  assert.deepEqual([place.view().change?.kind, place.asked, place.terminals.opened.length], ["waiting", [], 0]);
  assert.deepEqual(await place.current().turnOn(1, { conversation: null, isConfirmed: false }), { kind: "turnedOn" });
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
});

test("a bot that is turned off while a change waits keeps it for its start", async (context) => {
  const place = await working(context);
  place.status("working");
  place.ask(sonnet);
  await place.current().turnOff(1);
  await place.pass(2000);
  await place.turnOn();
  await place.pass();
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
});

test("the same request makes one change, and another content is refused", async (context) => {
  const place = await working(context);
  place.status("working");
  const request = randomUUID();
  assert.deepEqual([place.ask(sonnet, wait, request), place.ask(sonnet, wait, request), place.ask(haiku, wait, request)], [{ kind: "saved", change: 1 }, { kind: "saved", change: 1 }, { kind: "requestReused" }]);
  assert.deepEqual(place.current().undo(1, request), { kind: "requestReused" });
});

test("only a model and an effort of the list are accepted, and not the ones in use", async (context) => {
  const place = await working(context);
  for (const choice of [{ ...opus, model: "opus" }, { ...opus, model: "-x" }, { ...opus, effort: "bogus" }, { ...opus, effort: "" }]) assert.deepEqual(place.ask(choice), { kind: "optionNotFound" });
  assert.deepEqual(place.ask(opus), { kind: "alreadyUses" });
  assert.deepEqual(place.rows("select count(*) from model_change"), [[0]]);
});

test("a choice that the terminal changed is shown, and can be made again", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  place.uses(haiku);
  assert.deepEqual([place.view().now, place.view().chosen], [{ kind: "answered", ...haiku }, sonnet]);
  assert.equal(place.ask(haiku).kind, "saved");
});

test("a line that was closed stays closed, and its undo stays", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  assert.equal(place.current().hide(1), "hidden");
  await place.restart();
  assert.deepEqual([place.view().change, place.view().before], [null, { ...opus, change: 1 }]);
  assert.equal(place.current().hide(9), "notFound");
});

for (const state of ["waiting", "opening"]) {
  test(`a restored copy cancels a change that was ${state}`, async (context) => {
    const place = await working(context);
    place.write(`insert into model_change (bot, request, model, effort, accepts, state, asked_ms, step_ms, chosen_model, chosen_effort) values (1, '${randomUUID()}', '${sonnet.model}', '${sonnet.effort}', 'wait', '${state}', 1, 1, '${haiku.model}', '${haiku.effort}')`);
    place.write(`update bot set model = '${state === "opening" ? sonnet.model : haiku.model}', effort = '${state === "opening" ? sonnet.effort : haiku.effort}' where id = 1`);
    place.write("update team set is_copy = 1");
    await place.restart();
    assert.deepEqual(place.rows("select state from model_change"), [["cancelled"]]);
    assert.deepEqual(place.rows("select model, effort from bot where id = 1"), [[haiku.model, haiku.effort]]);
    assert.equal(place.view().change, null);
  });
}

test("a key that the server hadn't seen holds the change for two seconds", async (context) => {
  const place = await working(context);
  place.box.uses = 1;
  place.ask(sonnet);
  await place.pass(1000);
  assert.deepEqual(place.asked, []);
  await place.pass(2000);
  assert.deepEqual(place.terminals.closed, ["t1"]);
});

test("a key that arrives during the last reading keeps the terminal open", async (context) => {
  const place = await working(context);
  place.answers.of = async () => {
    place.seen.during = () => void (place.box.uses += 1);
    return { kind: "accepted" };
  };
  place.ask(sonnet);
  await place.settle();
  assert.deepEqual([place.terminals.closed, place.view().change?.kind], [[], "waiting"]);
});

test("a bot that is turned off during the reading isn't changed", async (context) => {
  const place = await working(context);
  place.seen.during = () => place.write("update bot set is_on = 0 where id = 1");
  place.ask(sonnet);
  await place.settle();
  assert.deepEqual([place.asked, place.view().change?.kind], [[], "waiting"]);
});

test("a removed bot takes its waiting change away", async (context) => {
  const place = await working(context);
  place.status("working");
  place.ask(sonnet);
  await place.current().remove(1);
  await place.pass(5000);
  assert.deepEqual([place.asked, place.terminals.opened.length, place.current().viewOf(1)], [[], 1, null]);
});

const closing = (place: Awaited<ReturnType<typeof working>>, session = 1) => place.write(`insert into model_change (bot, request, model, effort, accepts, state, closes, asked_ms, step_ms) values (1, '${randomUUID()}', '${sonnet.model}', '${sonnet.effort}', 'wait', 'closing', ${session}, ${place.clock.now}, ${place.clock.now})`);

test("a server that returns before the terminal was closed reads everything again, and never closes a bot that works or asks", async (context) => {
  const changes: readonly ((place: Awaited<ReturnType<typeof working>>) => void)[] = [
    (place) => place.status("working"),
    (place) => place.status("blocked", "permission"),
    (place) => void (place.box.hasTypedText = true),
    (place) => void (place.seen.background = running("new")),
  ];
  for (const change of changes) {
    const place = await working(context);
    closing(place);
    change(place);
    place.clock.now += 3_600_000;
    await place.restart();
    await place.pass(5000);
    assert.deepEqual([place.terminals.closed, place.view().change?.kind], [[], "waiting"]);
  }
});

test("a terminal that hc closes after the change gave up doesn't turn the bot off", async (context) => {
  const place = await working(context);
  place.terminals.ignoresClose = true;
  place.ask(sonnet);
  await place.pass(33_000);
  assert.equal(place.view().change?.kind, "failed");
  place.terminals.finish("t1", { reason: "killed", exitCode: null });
  await place.live().look(1);
  assert.deepEqual(place.rows("select is_on, off_reason from bot where id = 1"), [[1, null]]);
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), []);
});

test("a terminal that the user closes after a change still turns the bot off", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  await place.ready();
  place.terminals.finish(place.addressOf(), { reason: "killed", exitCode: null });
  await place.live().look(1);
  assert.deepEqual(place.rows("select is_on, off_reason from bot where id = 1"), [[0, "terminal closed"]]);
});

test("a server that returns late, with an empty list, doesn't close the terminal that got ready without it", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  const address = place.addressOf();
  place.status("working");
  place.listing.isEmpty = true;
  place.clock.now += 200_000;
  await place.restart();
  await place.pass(95_000);
  assert.deepEqual([place.terminals.closed, place.view().change?.kind, place.addressOf()], [["t1"], "done", address]);
});

test("a bot that opened three times in ten minutes can still change, and returns when the change fails", async (context) => {
  const place = await working(context);
  for (let count = 0; count < 2; count += 1) {
    place.terminals.finish(place.addressOf(), { reason: "exited", exitCode: null });
    await place.live().look(1);
  }
  place.status("idle");
  place.ask(sonnet);
  await place.pass(2000);
  assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
  place.terminals.finish(place.addressOf(), { reason: "exited", exitCode: 1 });
  await place.live().look(1);
  await place.live().look(1);
  assert.equal(place.view().change?.kind, "failed");
  assert.deepEqual(place.rows("select is_on, off_reason from bot where id = 1"), [[1, null]]);
  assert.equal(place.terminals.live().length, 1);
});

test("a bot that is being turned off isn't changed", async (context) => {
  const place = await working(context);
  place.terminals.ignoresClose = true;
  await place.current().turnOff(1);
  place.write(`insert into model_change (bot, request, model, effort, accepts, asked_ms, step_ms) values (1, '${randomUUID()}', '${sonnet.model}', '${sonnet.effort}', 'wait', 1, 1)`);
  await place.restart();
  await place.pass(5000);
  assert.deepEqual([place.asked, place.view().change?.kind], [[], "waiting"]);
});

test("the address of the bot is a new one after the change", async (context) => {
  const place = await working(context);
  place.ask(sonnet);
  await place.pass(2000);
  assert.equal(place.addressOf(), formatAddress(place.terminals.live()[0]?.session.address ?? assert.fail()));
});

test("a stop of another bot waits up to 20 seconds for a change of model, and is never said as done before", async (context) => {
  for (const [closesLater, kind] of [[true, "stopped"], [false, "modelChanging"]] as const) {
    const place = await working(context);
    place.write("insert into session (bot, opened_ms) values (2, 1); update bot set is_on = 1 where id = 2");
    assert.equal(place.team().board.setOperator(2, true, 1), "changed");
    const { id } = place.team().sessions.bot(2)?.session ?? assert.fail();
    place.terminals.ignoresClose = true;
    place.ask(sonnet);
    await place.pass(2000);
    const asked = place.current().stopAsBot({ session: id, bot: 1, reason: "Example" });
    await place.pass(3000);
    assert.deepEqual(place.rows("select count(*) from bot_order"), [[0]]);
    if (closesLater) place.terminals.ignoresClose = false;
    await place.pass(5000);
    if (closesLater) await place.ready();
    await place.pass(18_000);
    assert.equal((await asked).kind, kind);
    assert.deepEqual(place.rows("select count(*) from bot_order"), [[closesLater ? 1 : 0]]);
    assert.deepEqual(place.rows("select is_on from bot where id = 1"), [[closesLater ? 0 : 1]]);
  }
});

async function stoppedWithChange(context: TestContext) {
  const place = await working(context);
  place.write("insert into session (bot, opened_ms) values (2, 1); update bot set is_on = 1 where id = 2");
  assert.equal(place.team().board.setOperator(2, true, 1), "changed");
  const { id: session } = place.team().sessions.bot(2)?.session ?? assert.fail();
  assert.equal((await place.current().stopAsBot({ session, bot: 1, reason: "Example" })).kind, "stopped");
  place.ask(sonnet);
  await place.pass(2000);
  assert.equal(place.view().change?.kind, "waiting");
  return { ...place, session };
}

test("each refusal of a start by a bot comes before the model is asked, and leaves the change that waits as it was", async (context) => {
  type Place = Awaited<ReturnType<typeof stoppedWithChange>>;
  const off = (place: Place, reason: Parameters<ReturnType<Place["team"]>["sessions"]["turnOff"]>[1]) => place.team().sessions.turnOff(1, reason, place.clock.now);
  const cases: readonly [string, (place: Place) => unknown][] = [
    ["mayNotStart", (place) => place.team().board.setOperator(2, false, 2)],
    ["callerNotFound", (place) => place.write("update bot set is_on = 0 where id = 2")],
    ["notFound", (place) => (place.team().store.createProject({ name: "two", cardPrefix: "TWO" }), place.write("update bot set project = 2 where id = 1"))],
    ["offByUser", (place) => place.team().sessions.keepOff(1, 1)],
    ["offByUser", (place) => off(place, null)],
    ["offByAnother", (place) => place.write("insert into bot (project, name, agent, folder, description, created_ms) select project, 'cedar', agent, '/cedar', '', 1 from bot where id = 1; update bot_order set author = 3")],
    ["offByApp", (place) => off(place, "terminal closed")],
    ["offByApp", (place) => off(place, "conversation not opened")],
    ["offByApp", (place) => off(place, "conversation not chosen")],
    ["offByApp", (place) => off(place, "not opened after a limit")],
    ["neverOn", (place) => place.write("update session set terminal_created_ms = null, address = null where bot = 1; update bot set off_by = null where id = 1")],
    ["beingRemoved", (place) => place.write("update bot set removing_ms = 1 where id = 1")],
    ["limitOfCaller", (place) => Array.from({ length: 20 }, (_, count) => place.clock.now - 7_200_000 + count).forEach((at) => place.write(`insert into bot_order (bot, author, kind, created_ms) values (1, 2, 'start', ${at})`))],
    ["limitOfBot", (place) => [1, 2, 3].forEach(() => place.write(`insert into bot_order (bot, author, kind, created_ms) values (1, 2, 'start', ${place.clock.now})`))],
  ];
  for (const [kind, change] of cases) {
    const place = await stoppedWithChange(context);
    change(place);
    assert.equal((await place.current().startAsBot({ session: place.session, bot: 1 })).kind, kind);
    assert.deepEqual([place.view().change?.kind, place.asked], ["waiting", []], kind);
  }
});

test("a start that is refused after the model was asked puts the change back to wait, with the model of before", async (context) => {
  const cases: readonly [string, (place: Awaited<ReturnType<typeof stoppedWithChange>>) => unknown][] = [
    ["mayNotStart", (place) => place.team().board.setOperator(2, false, 2)],
    ["offByUser", (place) => place.team().sessions.keepOff(1, 1)],
  ];
  for (const [kind, change] of cases) {
    const place = await stoppedWithChange(context);
    const model = () => place.rows("select model, effort from bot where id = 1");
    const before = model();
    const opened = place.terminals.opened.length;
    place.answers.of = async () => (change(place), { kind: "accepted" });
    assert.equal((await place.current().startAsBot({ session: place.session, bot: 1 })).kind, kind);
    assert.deepEqual([place.view().change?.kind, model(), place.terminals.opened.length], ["waiting", before, opened], kind);
    place.answers.of = async () => ({ kind: "accepted" });
    assert.deepEqual(await place.current().turnOn(1), { kind: "turnedOn" });
    assert.deepEqual(optionsIn(place.terminals.opened.at(-1)?.command), asOptions(sonnet));
  }
});

test("a start by a bot that is refused leaves the change of model that waits as it was", async (context) => {
  const place = await stoppedWithChange(context);
  const folder = String(place.rows("select folder from bot where id = 1").flat()[0]);
  place.write("update bot set folder = '/nowhere' where id = 1");
  assert.deepEqual(await place.current().startAsBot({ session: place.session, bot: 1 }), { kind: "folderMissing" });
  assert.deepEqual([place.view().change?.kind, place.asked], ["waiting", []]);
  place.write(`update bot set folder = '${folder}' where id = 1`);
  assert.deepEqual(await place.current().startAsBot({ session: place.session, bot: 1 }), { kind: "turnedOn" });
  assert.deepEqual([place.asked, optionsIn(place.terminals.opened.at(-1)?.command)], [[sonnet], asOptions(sonnet)]);
});

test("a stop while the model is asked for the start of a bot is done after it opens", async (context) => {
  const place = await stoppedWithChange(context);
  const answer = Promise.withResolvers<QuestionAnswer>();
  place.answers.of = () => answer.promise;
  const started = place.current().startAsBot({ session: place.session, bot: 1 });
  while (!place.asked.length) await new Promise((resolve) => setImmediate(resolve));
  const stopped = place.current().stopAsBot({ session: place.session, bot: 1, reason: "Example" });
  await place.pass(1000);
  answer.resolve({ kind: "accepted" });
  assert.equal((await started).kind, "turnedOn");
  await place.ready();
  await place.pass(20_000);
  assert.deepEqual([(await stopped).kind, place.rows("select is_on from bot where id = 1")], ["stopped", [[0]]]);
});
