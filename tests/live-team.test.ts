import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import { TerminalsError } from "../server/core/ports/terminals.ts";
import { commandTextOf, hasCommand } from "../server/core/team/command-text.ts";
import { createLiveTeam } from "../server/core/team/live.ts";
import { createSaid } from "../server/core/team/said.ts";
import { createTeamReader } from "../server/http/team.ts";
import { noModel } from "./models.ts";
import { createImageRules } from "../server/core/team/images-text.ts";
import { world } from "./team-world.ts";

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const command = "/it's a team/bin/guild";

async function liveTeam(context: TestContext, agent?: readonly string[]) {
  const place = await world(context, undefined, command, agent);
  const { team, sessions } = await place.open();
  const looks = context.mock.method(sessions, "look");
  const settled = async () => {
    await Promise.race([Promise.allSettled(looks.mock.calls.map(({ result }) => result)), pause(1000)]);
    await pause(0);
  };
  const timers = new Map<() => void, number>();
  let changes = 0;
  const said = createSaid({ store: team.said, imagesOf: () => new Map(), sentWith: () => [{ mark: "m", kind: "message", text: "hi", parts: null, room: null, author: { kind: "bot", bot: 2, name: "before" } }] as never });
  const live = createLiveTeam({
    images: createImageRules("/images", ["claude"]),
    store: team.store,
    sessionStore: team.sessions,
    sessions,
    command,
    models: { ...sessions, stopAsBot: (stop) => sessions.stopAsBot(stop, () => false), viewOf: () => noModel, optionsOf: () => assert.fail(), readOptions: () => assert.fail(), readOptionsFor: () => assert.fail(), change: () => assert.fail(), changeAsBot: () => assert.fail(), modelsFor: () => assert.fail(), undo: () => assert.fail(), cancel: () => assert.fail(), hide: () => assert.fail(), start: () => undefined, stop: () => undefined },
    background: { viewOf: () => ({ kind: "notKnown" }), stepOf: () => ({ kind: "notKnown" }) },
    said,
    permissions: { viewOf: () => ({ place: "off", open: null, last: null }) },
    questions: { viewOf: () => ({ place: "off", open: null, last: null }) },
    create: () => assert.fail("nothing is created"),
    terminals: () => place.terminals.live(),
    onChange: () => void (changes += 1),
    now: () => 1,
    after: (milliseconds, run) => {
      timers.set(run, milliseconds);
      return () => void timers.delete(run);
    },
  });
  const tick = async () => {
    const [[run, milliseconds] = assert.fail("nothing waits")] = timers;
    assert.equal(milliseconds, 5000);
    timers.delete(run);
    run();
    await settled();
  };
  return { ...place, team, said, settled, live, changes: () => changes, looksAt: (id: number) => looks.mock.calls.filter(({ arguments: [bot] }) => bot === id).length, timers, tick, state: (id: number) => live.bots().find((bot) => bot.id === id)?.state };
}

test("the page receives the text that a bot didn't receive because of an option of the user, with its name of now", async (context) => {
  const { live, team } = await liveTeam(context, ["claude", "--append-system-prompt", "mine"]);
  const shown = () => live.bots()[0]?.command;
  assert.equal(shown(), null);
  await live.turnOn(1);
  assert.deepEqual(shown(), { kind: "ownOption", text: commandTextOf("ant", command) });
  live.rename(1, "maple");
  assert.deepEqual(shown(), { kind: "ownOption", text: commandTextOf("maple", command) });
  assert.ok(hasCommand(`# maple\n\n${commandTextOf("maple", command)}\n`, command));
  assert.deepEqual(team.sessions.bot(1)?.session?.command, { kind: "ownOption" });
});

test("a text that the app gave is shown as the bot received it, also after a new name", async (context) => {
  const { live } = await liveTeam(context);
  await live.turnOn(1);
  live.rename(1, "maple");
  assert.deepEqual(live.bots()[0]?.command, { kind: "given", text: commandTextOf("ant", command) });
});

test("the page receives each pin at once, and a bot without one has no field for it", async (context) => {
  const { live, changes } = await liveTeam(context);
  const pins = () => live.bots().map((bot) => ("pinnedAtMilliseconds" in bot ? bot.pinnedAtMilliseconds : "none"));
  assert.deepEqual(pins(), ["none", "none"]);
  assert.deepEqual([live.pin(2), live.pin(1)], ["pinned", "pinned"]);
  assert.deepEqual([pins(), changes()], [[2, 1], 2]);
  live.unpin(2);
  assert.deepEqual([pins(), changes()], [[2, "none"], 3]);
});

test("a team that is quiet asks nothing of hc", async (context) => {
  const { live, terminals, tick, settled } = await liveTeam(context);
  await live.turnOn(1);
  live.start();
  await settled();
  const list = context.mock.method(terminals, "list");
  const read = context.mock.method(terminals, "read");
  await tick();
  await tick();
  assert.deepEqual([list.mock.callCount(), read.mock.callCount()], [0, 0]);
});

test("a terminal that ended opens again at the next look, and nothing opens after the stop", async (context) => {
  const { live, terminals, timers, tick, state } = await liveTeam(context);
  live.start();
  await live.turnOn(1);
  terminals.finish("t1", { reason: "exited", exitCode: null });
  await tick();
  assert.deepEqual(terminals.live().map(({ session }) => formatAddress(session.address)), ["t2"]);
  assert.deepEqual([live.bots()[0]?.address, state(1)], ["t2", { kind: "starting" }]);
  live.stop();
  assert.equal(timers.size, 0);
});

test("a look that takes long isn't repeated, and doesn't stop the other bots", async (context) => {
  const { live, terminals, tick, clock, looksAt } = await liveTeam(context);
  await live.turnOn(1);
  await live.turnOn(2);
  live.start();
  terminals.onOpen = (open) => (terminals.opened.at(-1)?.name.endsWith("-1") ? new Promise<Address>(() => undefined) : Promise.resolve(open()));
  terminals.finish("t1", { reason: "exited", exitCode: null });
  await tick();
  terminals.finish("t2", { reason: "exited", exitCode: null });
  clock.now += 60_000;
  await tick();
  await tick();
  assert.equal(looksAt(1), 1);
  assert.equal(terminals.opened.length, 4);
  assert.equal(terminals.live().length, 1);
});

test("a bot that couldn't be turned off or removed goes on at the next look", async (context) => {
  const { live, terminals, tick, state } = await liveTeam(context);
  live.start();
  await live.turnOn(1);
  await live.turnOn(2);
  terminals.failsRead = new TerminalsError("timeout", false);
  await live.turnOff(1);
  assert.equal(await live.remove(2), "removing");
  assert.deepEqual(state(1), { kind: "stuck", problem: { kind: "terminalsUnavailable" } });
  terminals.failsRead = null;
  await tick();
  assert.deepEqual([state(1), state(2)], [{ kind: "off", reason: null }, undefined]);
  assert.equal(terminals.live().length, 0);
});

test("the last message has the name that its author has now", async (context) => {
  const { live, said } = await liveTeam(context);
  said.heard(1, { written: [{ kind: "received", atMilliseconds: 1, text: '<guild id="m" from="before">\nhi\n</guild>' }], answer: null, conversation: "one" });
  live.rename(2, "pebble");
  assert.deepEqual(live.bots()[0]?.lastMessage, { author: { kind: "bot", bot: 2, name: "pebble" }, atMilliseconds: 1, text: "hi" });
});

test("each action and each look tells the page, also when the action is refused or fails", async (context) => {
  const { live, terminals, changes, tick, settled } = await liveTeam(context);
  const tells = async (action: () => unknown) => {
    const before = changes();
    await Promise.resolve(action()).catch(() => undefined);
    return changes() > before;
  };
  const actions = [
    () => live.createProject({ name: "two", cardPrefix: "TWO" }), () => live.rename(1, "cod"), () => live.describe(1, "writes", null), () => live.describeAsBot({ session: 1, name: "ant", version: 1, description: "a" }), () => live.undoChange(1, 1), () => live.chooseLookAsBot({ session: 1, name: "ant", version: 1, look: { class: "bard" } }), () => live.chooseLook(1, 1, { class: "bard" }), () => live.chooseLeadAsBot({ session: 1, name: "ant", version: 1, lead: "bay" }), () => live.chooseLead(1, 1, 2), () => live.createCategory(1, 1, "builders"), () => live.renameCategory(1, 2, "painters"), () => live.orderCategories(1, 3, [1]), () => live.chooseCategory(1, 4, 1), () => live.removeCategory(1, 5), () => live.see(1, 5), () => live.turnOn(1), () => live.turnOn(9), () => live.turnOff(1), () => live.remove(2),
    () => live.closeLeftOver({ address: "t9", createdAtMilliseconds: 1 }),
    () => ((terminals.failsRead = new TerminalsError("timeout", false)), live.closeLeftOver({ address: "t9", createdAtMilliseconds: 1 })),
  ];
  for (const [index, action] of actions.entries()) assert.ok(await tells(action), `action ${index}`);
  terminals.failsRead = null;
  live.start();
  await settled();
  assert.ok(await tells(tick));
});

test("a database that can't be read shows only the team as unavailable, and the looks go on", async (context) => {
  const { live, team, tick, timers } = await liveTeam(context);
  const logged: string[] = [];
  const failedCopy = { reason: "no space", lastGoodDay: null };
  const read = createTeamReader("team", live, { view: () => ({ pause: null, limits: [], bots: [] }) }, { list: () => [] }, () => failedCopy, () => true, ["claude"], (text) => void logged.push(text));
  const state = read();
  assert.deepEqual([state?.kind, state?.kind === "ready" && [state.id, state.projects.length, state.bots.length, state.agents, state.failedCopy, state.isGuildClosed]], ["ready", ["team", 1, 2, ["claude"], failedCopy, true]]);
  const failing = [context.mock.method(team.store, "projects"), context.mock.method(team.sessions, "bots")];
  failing.forEach(({ mock }) => mock.mockImplementation(() => assert.fail("disk I/O error")));
  live.start();
  await tick();
  assert.equal(timers.size, 1);
  assert.deepEqual([read(), read()], [{ kind: "unavailable" }, { kind: "unavailable" }]);
  assert.deepEqual(logged, ["The team can't be read: disk I/O error"]);
  failing.forEach(({ mock }) => mock.restore());
  assert.equal(read()?.kind, "ready");
});
