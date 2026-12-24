import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import { TerminalsError } from "../server/core/ports/terminals.ts";
import { createLiveTeam } from "../server/core/team/live.ts";
import { world } from "./team-world.ts";

const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

async function liveTeam(context: TestContext) {
  const place = await world(context);
  const { team, sessions } = await place.open();
  const looks = context.mock.method(sessions, "look");
  const timers = new Map<() => void, number>();
  const live = createLiveTeam({
    store: team.store,
    sessionStore: team.sessions,
    sessions,
    create: () => assert.fail("nothing is created"),
    terminals: () => place.terminals.live(),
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
  return { ...place, live, looksAt: (id: number) => looks.mock.calls.filter(({ arguments: [bot] }) => bot === id).length, timers, tick, state: (id: number) => live.bots().find((bot) => bot.id === id)?.state };
}

test("a team that is quiet asks nothing of hc", async (context) => {
  const { live, terminals, tick } = await liveTeam(context);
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
