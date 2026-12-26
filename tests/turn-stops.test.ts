import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createAntigravity } from "../server/adapters/antigravity/agent.ts";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createDroidBot } from "../server/adapters/harnesses/droid/agent.ts";
import { createMessages } from "../server/core/messages/messages.ts";
import type { Address } from "../server/core/ports/address.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { isEndedByUser } from "../server/core/team/run-counts.ts";
import { createTurnStops, pressAgainAfter } from "../server/core/team/turn-stops.ts";
import { createWorkingTurns } from "../server/core/team/working-turns.ts";
import { teamRoutes } from "../server/http/team.ts";
import { reply, started } from "./card-world.ts";
import { boxWithText, complete, deliveringWorld, interrupted } from "./delivering-world.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";

type Base = Awaited<ReturnType<typeof deliveringWorld>>;
type Status = Parameters<Base["status"]>[1];
const claude = createClaude(["claude"]);

function stopping(world: Base) {
  const keys: string[] = [];
  const open = { permission: false, question: false };
  const hc = { answers: true, onRead: () => undefined as void, waits: null as Promise<void> | null };
  const program = { agent: { stopsTurnSafely: true } };
  // The list that the server follows. It can be older than what hc answers.
  let listed = world.terminals.live();
  const step = { kind: "notKnown" as "notKnown" | "onlyBackground" };
  const messages = createMessages({
    terminals: {
      read: async (address: Address) => {
        hc.onRead();
        await hc.waits;
        return world.terminals.read(address);
      },
      send: () => assert.fail("nothing is typed"), screen: () => assert.fail(),
      interrupt: async ({ terminal }) => {
        keys.push(terminal);
        if (!hc.answers) throw new Error("no answer");
      },
    },
    agents: [claude], isReachable: () => true, answers: async () => true, onChange: () => undefined, now: () => world.clock.now,
    listed: ({ address }) => listed.find(({ session }) => session.address.terminal === address.terminal) ?? null,
    savedHeld: (session) => world.queue().savedHeld(session), onBox: (session, held) => world.queue().boxChanged(session, held),
  });
  world.boxes.of = messages.boxOf;
  world.boxes.release = messages.release;
  world.boxes.hold = messages.hold;
  const turns = createWorkingTurns(() => listed, () => world.clock.now);
  const { sessions, turnStops: store } = world.team();
  const stops = createTurnStops({
    sessions, store, programs: new Map([["claude", program]]), terminals: () => listed, turns, press: messages.stopTurn, now: () => world.clock.now, after: world.after,
    background: { stepOf: () => step }, permissions: { viewOf: () => ({ place: "here", open: open.permission ? ({} as never) : null, last: null }) }, questions: { viewOf: () => ({ place: "here", open: open.question ? ({} as never) : null, last: null }) as never },
  });
  const follow = () => {
    listed = world.terminals.live();
    turns.changed();
  };
  follow();
  return {
    keys, open, hc, program, step, messages, follow, ...stops,
    is: (state: Status, changes: Partial<Terminal> = {}) => {
      world.clock.now += 1;
      world.status(1, state);
      world.terminals.change(world.terminalOf(1), changes);
      follow();
    },
    turn: () => stops.offeredTo(1) ?? assert.fail("no turn to stop"),
  };
}

async function working(context: TestContext) {
  const world = await deliveringWorld(context, ["maple", "biscuit"]);
  world.fromUser("one", 1);
  world.fromUser("two", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  return { world, ...stopping(world) };
}

test("Stop ends the turn of a bot, never sends its message again, and the next one goes alone after the box is empty", async (context) => {
  for (const said of [[reply("I am writing")], [{ kind: "step", title: "Run the tests" } as const]]) {
    const { world, turn, stop, keys, is, messages } = await working(context);
    world.terminals.screens.set("t1", boxWithText);
    world.tell(1, ...said);
    assert.equal(await stop(1, turn()), "pressed");
    assert.deepEqual([keys, world.states()], [["t1"], ["arrived", "waiting"]]);
    world.tell(1, interrupted);
    is("idle");
    await world.look(1);
    await world.advance(3000);
    assert.deepEqual([world.states(), world.reasons(), world.held(1), world.terminals.sent.length], [["interrupted", "waiting"], ["stopped by the user", null], "stopped", 1]);
    assert.deepEqual(world.team().inbox.troubles(world.clock.now).ended.map(({ wasStopped }) => wasStopped), [true]);
    messages.release("t1", 1000);
    world.team().queue.emptyBox(1);
    await world.look(1);
    await world.advance(3000);
    assert.deepEqual([world.states().slice(0, 2), world.terminals.sent.length], [["interrupted", "sending"], 2]);
    assert.match(world.terminals.sent[1]?.text ?? "", /two/);
    assert.doesNotMatch(world.terminals.sent[1]?.text ?? "", /one/);
    assert.deepEqual(world.team().inbox.troubles(world.clock.now).ended, []);
  }
});

// With the team paused no reading of the box is due, so the page has the notice with its button.
function boxInPause({ queue }: Pick<Awaited<ReturnType<typeof deliveringWorld>>, "queue">) {
  queue().pause();
  const box = queue().view().bots.find(({ bot }) => bot === 1)?.box ?? assert.fail("the box isn't held");
  queue().goOn();
  return box;
}

test("with its box seen empty, the next message goes without a click, a new Stop holds it again, and an old click releases nothing", async (context) => {
  const { world, turn, stop, is, messages } = await working(context);
  const box = () => world.queue().view().bots.find(({ bot }) => bot === 1)?.box ?? null;
  await stop(1, turn());
  world.tell(1, interrupted);
  is("idle");
  const old = boxInPause(world);
  await world.look(1);
  await world.advance(1500);
  assert.equal(box(), null);
  await world.advance(4000);
  assert.deepEqual([world.states(), world.held(1), box(), messages.boxOf({ address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 1000 }).wasStopped], [["interrupted", "sending"], null, null, false]);
  assert.deepEqual(world.team().inbox.troubles(world.clock.now).ended, []);
  world.receives(1);
  world.tell(1, interrupted);
  is("idle");
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual([world.states(), world.held(1), world.queue().emptyBox(1, old), world.held(1)], [["interrupted", "interrupted"], "stopped", "changed", "stopped"]);
});

test("after a send that hc refuses, the box is held by the Stop again, also outside the queue", async (context) => {
  const { world, turn, stop, is, messages } = await working(context);
  const session = { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 1000 };
  world.terminals.onSend = async () => ({ kind: "refused", reason: "notIdle" });
  await stop(1, turn());
  world.tell(1, interrupted);
  is("idle");
  await world.look(1);
  await world.advance(5000);
  assert.deepEqual([world.terminals.sent.length, world.states(), world.held(1), messages.heldBecause(session)], [2, ["interrupted", "waiting"], "stopped", "stopped"]);
});

test("a user who says that the box is empty during the last reading releases it, and one message goes", async (context) => {
  const { world, turn, stop, is } = await working(context);
  await stop(1, turn());
  world.tell(1, interrupted);
  is("idle");
  const box = boxInPause(world);
  world.terminals.onScreen = () => {
    if (world.terminals.screensRead === 2) assert.equal(world.queue().emptyBox(1, box), "emptied");
  };
  await world.look(1);
  await world.advance(5000);
  assert.deepEqual([world.terminals.sent.length, world.held(1), world.rows("select count(*) from mark where released_box is not null")], [2, null, [[0]]]);
});

test("a turn without an end after Stop is also stopped by the user, and one that ended well isn't", async (context) => {
  for (const [entries, state, reason] of [[[], "interrupted", "stopped by the user"], [[reply("ready"), complete], "finished", null]] as const) {
    const { world, turn, stop, is } = await working(context);
    await stop(1, turn());
    world.tell(1, ...entries);
    is("idle");
    await world.look(1);
    await world.advance(24_000);
    assert.deepEqual([world.states()[0], world.reasons()[0]], [state, reason]);
  }
});

test("a terminal that ends right after Stop keeps the user as the reason", async (context) => {
  for (const [isAsked, reason] of [[true, "stopped by the user"], [false, "the terminal ended"]] as const) {
    const { world, turn, stop } = await working(context);
    if (isAsked) await stop(1, turn());
    world.tell(1, interrupted);
    world.terminals.finish("t1", { reason: "killed", exitCode: null });
    await world.look(1);
    assert.deepEqual([world.states()[0], world.reasons()[0]], ["interrupted", reason]);
  }
});

test("an Esc in the terminal keeps its own reason", async (context) => {
  const { world, is } = await working(context);
  world.tell(1, interrupted);
  is("idle");
  await world.look(1);
  await world.advance(3000);
  assert.equal(world.reasons()[0], "stopped");
});

test("a text of the user in the box stays there, and the queue stays held", async (context) => {
  const { world, turn, stop, messages, is, keys } = await working(context);
  const session = world.terminals.live()[0]?.session ?? assert.fail();
  messages.typed(session, "my text");
  await stop(1, turn());
  world.tell(1, interrupted);
  is("idle");
  await world.look(1);
  await world.advance(5000);
  assert.deepEqual([keys, messages.boxOf(session).hasTypedText, world.terminals.sent.length, world.held(1)], [["t1"], true, 1, "stopped"]);
});

test("two clicks and two pages press one key, and another only after 5 s in the same turn", async (context) => {
  const { world, turn, stop, keys } = await working(context);
  const shown = turn();
  assert.deepEqual(await Promise.all([stop(1, shown), stop(1, shown)]), ["pressed", "pressed"]);
  world.clock.now += pressAgainAfter - 1;
  assert.deepEqual([await stop(1, shown), keys.length], ["pressed", 1]);
  world.clock.now += 1;
  assert.deepEqual([await stop(1, shown), keys.length], ["pressed", 2]);
});

test("a click for an older turn doesn't let the present one get a second key", async (context) => {
  const { world, turn, stop, keys } = await working(context);
  const shown = turn();
  assert.deepEqual([await stop(1, shown), await stop(1, "0.1"), await stop(1, shown), keys.length], ["pressed", "anotherTurn", "pressed", 1]);
  world.clock.now += pressAgainAfter;
  await stop(1, shown);
  assert.equal(keys.length, 2);
});

test("a click while a slow reading goes on waits for it, and the 5 s count from the key", async (context) => {
  const { world, turn, stop, keys, hc } = await working(context);
  const slow = Promise.withResolvers<void>();
  hc.waits = slow.promise;
  const shown = turn();
  const first = stop(1, shown);
  world.clock.now += pressAgainAfter + 1;
  const second = stop(1, shown);
  slow.resolve();
  assert.deepEqual([await first, await second, keys.length], ["pressed", "pressed", 1]);
  world.clock.now += pressAgainAfter - 1;
  assert.deepEqual([await stop(1, shown), keys.length], ["pressed", 1]);
});

test("a Stop that the agent ignored doesn't explain a later end", async (context) => {
  for (const end of ["terminal", "turn"] as const) {
    const { world, turn, stop, hc, is } = await working(context);
    hc.answers = false;
    await stop(1, turn());
    await world.advance(60_000);
    if (end === "terminal") world.terminals.finish("t1", { reason: "exited", exitCode: 1 });
    if (end === "turn") is("idle");
    await world.look(1);
    await world.advance(25_000);
    assert.deepEqual([world.states()[0], world.reasons()[0]], ["interrupted", end === "terminal" ? "the terminal ended" : "the turn has no end"]);
  }
});

test("a click after the end of the turn, or in the next one, presses nothing, also when hc keeps the count of turns", async (context) => {
  for (const count of [1, 2]) {
    const { world, turn, stop, keys, is } = await working(context);
    const shown = turn();
    is("idle", { turn: count });
    assert.equal(await stop(1, shown), "ended");
    is("working", { turn: count });
    assert.equal(await stop(1, shown), "anotherTurn");
    assert.deepEqual([keys, world.rows("select * from turn_stop"), world.held(1)], [[], [], null]);
    assert.notEqual(turn(), shown);
  }
});

test("a question in the middle and a new count while the agent works keep or change the turn, and never mix two", async (context) => {
  const { turn, is, offeredTo, stop, keys } = await working(context);
  const shown = turn();
  is("working");
  assert.equal(turn(), shown);
  is("blocked");
  is("blocked", { turn: 2 });
  assert.deepEqual([offeredTo(1), await stop(1, shown)], [null, "notOffered"]);
  is("working");
  assert.equal(turn(), shown);
  is("working", { turn: 7 });
  assert.deepEqual([await stop(1, shown), keys], ["anotherTurn", []]);
});

test("when hc already has the next turn and the list doesn't, nothing is pressed", async (context) => {
  const { world, turn, stop, keys, follow } = await working(context);
  const shown = turn();
  world.clock.now += 5;
  world.status(1, "working");
  const stopped = stop(1, shown);
  await world.settle();
  assert.deepEqual(keys, []);
  world.terminals.change("t1", { turn: 2 });
  follow();
  await world.advance(100);
  assert.deepEqual([await stopped, keys], ["anotherTurn", []]);
});

test("a list that is only late presses when it arrives, and one that never arrives presses nothing", async (context) => {
  for (const arrives of [true, false]) {
    const { world, turn, stop, keys, follow } = await working(context);
    const shown = turn();
    world.clock.now += 5;
    world.status(1, "working");
    const stopped = stop(1, shown);
    await world.settle();
    if (arrives) follow();
    await world.advance(1000);
    assert.deepEqual([await stopped, keys], arrives ? ["pressed", ["t1"]] : ["notRead", []]);
  }
});

test("a question that opens while hc is read stops the key", async (context) => {
  const { turn, stop, keys, hc, open, world } = await working(context);
  hc.onRead = () => void (open.question = true);
  const stopped = stop(1, turn());
  await world.advance(100);
  assert.deepEqual([await stopped, keys, world.held(1)], ["notOffered", [], null]);
});

test("Stop isn't offered with a permission or a question open, only work in the background, another program or no terminal", async (context) => {
  const { world, turn, offeredTo, stop, open, step, program, keys, follow } = await working(context);
  const shown = turn();
  const refuses = async (change: () => void, back: () => void, answer: string) => {
    change();
    assert.deepEqual([offeredTo(1), await stop(1, shown)], [null, answer]);
    back();
    assert.equal(offeredTo(1), shown);
  };
  await refuses(() => void (open.permission = true), () => void (open.permission = false), "notOffered");
  await refuses(() => void (open.question = true), () => void (open.question = false), "notOffered");
  await refuses(() => void (step.kind = "onlyBackground"), () => void (step.kind = "notKnown"), "ended");
  await refuses(() => void (program.agent.stopsTurnSafely = false), () => void (program.agent.stopsTurnSafely = true), "notOffered");
  world.terminals.finish("t1", { reason: "killed", exitCode: null });
  follow();
  assert.deepEqual([offeredTo(1), await stop(1, shown), await stop(9, shown), keys], [null, "ended", "notFound", []]);
  assert.deepEqual([claude, createDroidBot(["droid"]), createAntigravity(["agy"])].map((agent) => "stopsTurnSafely" in agent && agent.stopsTurnSafely), [true, false, false]);
});

test("a stop without an answer of hc isn't sure, holds the box and is saved", async (context) => {
  const { world, turn, stop, hc } = await working(context);
  hc.answers = false;
  assert.equal(await stop(1, turn()), "unconfirmed");
  assert.deepEqual([world.held(1), world.rows("select bot, session, delivery from turn_stop")], ["stopped", [[1, 1, 1]]]);
});

test("a stop that can't be saved presses nothing, and can be asked again", async (context) => {
  const { world, turn, stop, keys } = await working(context);
  world.write("create trigger broken before insert on turn_stop begin select raise(abort, 'no space'); end");
  await assert.rejects(stop(1, turn()), /no space/);
  assert.deepEqual([keys, world.held(1)], [[], null]);
  world.write("drop trigger broken");
  assert.equal(await stop(1, turn()), "pressed");
});

test("a card in work ends as stopped by the user, its number is in the conversation, and the rule of the bots sees the user", async (context) => {
  const world = await started(context);
  const { turn, stop, is } = stopping(world);
  await stop(1, turn());
  const asked = world.clock.now;
  const find = () => world.team().turnStops.find(1, asked, asked);
  assert.deepEqual(find(), { card: 1 });
  world.tell(1, interrupted);
  is("idle");
  await world.look(1);
  await world.advance(9000);
  assert.deepEqual(world.rows("select state, reason, ended_by from card_run"), [["interrupted", "stopped by the user", "user"]]);
  assert.ok(isEndedByUser({ state: "interrupted", endedBy: "user", reason: "stopped by the user", isStartedByUser: false, hasBegun: true, startChange: null }));
  assert.deepEqual(find(), { card: 1 });
  assert.equal(world.place(), "doing");
  await world.advance(60_000);
  assert.deepEqual(world.rows("select count(*) from card_run"), [[1]]);
});

test("Stop in a turn that a work in the background began ends the card that waits, without a reminder, and an ignored Stop doesn't", async (context) => {
  for (const isIgnored of [false, true]) {
    const world = await started(context, 1, { reminds: true });
    world.works.startedAtMilliseconds = world.clock.now;
    world.works.running.set(1, ["tests"]);
    await world.ends(complete);
    const { turn, stop, is } = stopping(world);
    world.works.running.delete(1);
    is("working");
    await stop(1, turn());
    const asked = world.clock.now;
    assert.deepEqual([world.rows("select delivery, run from turn_stop"), world.team().turnStops.find(1, asked, asked)], [[[null, 1]], { card: 1 }]);
    if (isIgnored) await world.advance(60_000);
    is("idle");
    await world.advance(60_000);
    assert.deepEqual(world.rows("select state, reason, ended_by from card_run"), isIgnored ? [["open", null, null]] : [["interrupted", "stopped by the user", "user"]]);
    assert.equal(world.rows("select 1 from message where run_part = 'reminder'").length, isIgnored ? 1 : 0);
  }
});

test("the route needs the turn, and gives each answer", async () => {
  const answers = { pressed: 200, unconfirmed: 200, ended: 200, anotherTurn: 200, notOffered: 409, notRead: 503, notFound: 404 };
  const asked: unknown[] = [];
  const ask = (kind: string, body: unknown) => {
    const team = { stopTurn: async (...given: readonly unknown[]) => (asked.push(given), kind) };
    const route = teamRoutes(team as never, {} as never).find(({ pattern }) => pattern === "/api/team/bots/:id/stop-turn") ?? assert.fail();
    return route.answer({ parameters: { id: "3" }, body } as never);
  };
  for (const [kind, status] of Object.entries(answers)) {
    const answer = await ask(kind, { turn: "1.5" });
    assert.equal(answer.status, status, kind);
    if (status === 200) assert.deepEqual(answer.body, { kind });
  }
  assert.deepEqual(asked[0], [3, "1.5"]);
  for (const body of [null, {}, { turn: 1 }, { turn: "" }, { turn: "x".repeat(101) }]) assert.equal((await ask("pressed", body)).status, 400);
  assert.equal(asked.length, 7);
});

test("false hc: the page sees the turn, stops it once, and an old click doesn't stop the next one", async (context) => {
  const session = fakeSession(context);
  const place = (name: string) => join(session.folder, name);
  ["home", "maple"].forEach((name) => mkdirSync(place(name)));
  writeFileSync(place("claude"), "#!/bin/sh\nexec sleep 60\n", { mode: 0o700 });
  const server = await run(context, { ...session, options: { ...session.options, environment: { ...session.options.environment, HOME: place("home") } } }, { team: { folder: place("team") }, agents: { claude: [place("claude")] } });
  const post = (path: string, body: object) => fetch(`${server.origin}/api/team/${path}`, { method: "POST", headers: { origin: server.origin, authorization: `Bearer ${server.token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const bot = () => {
    const team = server.states.at(-1)?.team;
    return team?.kind === "ready" ? team.bots[0] : undefined;
  };
  const stopOf = () => {
    const turn = bot()?.turn;
    return turn?.kind === "running" ? turn.stop : undefined;
  };
  const says = (state: string) => appendFileSync(place("events"), `${JSON.stringify({ type: "status", terminal: "t1", data: { reported: true, status: { state, app: "claude" }, status_ms: Date.now() } })}\n`);
  const keys = () => readFileSync(place("events"), "utf8").split("\n").filter((line) => line.includes('"idle"')).length;
  assert.equal((await post("projects", { name: "one", cardPrefix: "ONE" })).status, 201);
  assert.equal((await post("bots", { project: 1, name: "maple", agent: "claude", folder: place("maple"), description: "", reusesFolder: false })).status, 201);
  await post("bots/1/start", {});
  await until(() => bot()?.address === "t1");
  says("working");
  await until(() => stopOf() !== undefined);
  const turn = stopOf() ?? assert.fail();
  const answers = await Promise.all([post("bots/1/stop-turn", { turn }), post("bots/1/stop-turn", { turn })]);
  assert.deepEqual(await Promise.all(answers.map((answer) => answer.json())), [{ kind: "pressed" }, { kind: "pressed" }]);
  await until(() => bot()?.turn.kind === "none");
  assert.equal(keys(), 1);
  says("working");
  await until(() => stopOf() !== undefined && stopOf() !== turn);
  await new Promise((resolve) => setTimeout(resolve, pressAgainAfter));
  assert.deepEqual([await (await post("bots/1/stop-turn", { turn })).json(), keys()], [{ kind: "anotherTurn" }, 1]);
});

test("a second click right after a stop without an answer presses no other key", async (context) => {
  const { world, turn, stop, hc, keys } = await working(context);
  hc.answers = false;
  const shown = turn();
  await stop(1, shown);
  world.clock.now += pressAgainAfter - 1;
  assert.equal(await stop(1, shown), "unconfirmed");
  assert.deepEqual(keys, ["t1"]);
});

test("the next turn that begins during the reading, in hc and in the list, gets no key", async (context) => {
  const { world, turn, stop, keys, hc, follow } = await working(context);
  let isNext = false;
  hc.onRead = () => {
    if (isNext) return;
    isNext = true;
    world.clock.now += 5;
    world.status(1, "working");
    world.terminals.change("t1", { turn: 2 });
    follow();
  };
  const stopped = stop(1, turn());
  await world.advance(100);
  assert.deepEqual([await stopped, keys], ["anotherTurn", []]);
});

// Its card waits for a work in the background, so no message is open.
const finished = async (context: TestContext) => {
  const world = await started(context, 1, { reminds: true });
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["tests"]);
  await world.ends(complete);
  return world;
};

test("a stop of another bot, outside a message, isn't of the card of this one", async (context) => {
  const world = await finished(context);
  world.team().turnStops.save({ bot: 2, session: 2, askedAtMilliseconds: 9 });
  assert.deepEqual(world.rows("select run from turn_stop"), [[null]]);
});

test("a stop after the card ended, outside a message, is of no card", async (context) => {
  const world = await finished(context);
  world.write("update card_run set state = 'interrupted', ended_ms = 9, reason = 'stopped by the user', ended_by = 'user', after_change = (select max(id) from card_change), step = 0");
  world.team().turnStops.save({ bot: 1, session: 1, askedAtMilliseconds: 9 });
  assert.deepEqual(world.rows("select run from turn_stop"), [[null]]);
});
