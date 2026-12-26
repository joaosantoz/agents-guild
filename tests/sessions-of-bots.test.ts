import assert from "node:assert/strict";
import { mkdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { type Address, formatAddress } from "../server/core/ports/address.ts";
import { type Terminal, type TerminalEnd, TerminalsError } from "../server/core/ports/terminals.ts";
import { world } from "./team-world.ts";

const idle: Terminal["status"] = { state: "idle", program: "claude-code", blockedKind: null, message: null };
const crash: TerminalEnd = { reason: "exited", exitCode: null };
const doubt = () => new TerminalsError("timeout", false);
const never = () => new Promise<never>(() => undefined);
const minute = 60_000;
const nothingAsked = (): Address => assert.fail("nothing was asked");

test("a bot opens in its folder, with its labels, a fixed name and a conversation chosen by the server", async (context) => {
  const { start, folder, terminals, rows } = await world(context);
  const sessions = await start();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  const [[team]] = rows("select id from team") as [[string]];
  assert.deepEqual(terminals.opened, [{ machine: null, name: `bot-${team.slice(0, 8)}-1`, directory: join(folder, "ant"), labels: { "guild.team": team, "guild.session": "1" }, command: ["claude", "--session-id", "conversation-1"] }]);
  assert.deepEqual(rows("select bot, address, terminal_created_ms, conversation, ended_ms from session"), [[1, "t1", 1000, "conversation-1", null]]);
  assert.deepEqual(await sessions.turnOn(1), { kind: "alreadyOn" });
  assert.deepEqual(await sessions.turnOn(9), { kind: "notFound" });
  assert.equal(terminals.live().length, 1);
});

test("two requests together open one terminal", async (context) => {
  const { start, terminals } = await world(context);
  const sessions = await start();
  assert.deepEqual(await Promise.all([sessions.turnOn(1), sessions.turnOn(1)]), [{ kind: "turnedOn" }, { kind: "alreadyOn" }]);
  assert.equal(terminals.opened.length, 1);
});

test("the server dies before the terminal opens: the next one waits 10 seconds and opens one", async (context) => {
  const { start, terminals, clock } = await world(context);
  terminals.onOpen = never;
  void (await start()).turnOn(1);
  while (!terminals.opened.length) await new Promise((resolve) => setImmediate(resolve));
  terminals.onOpen = async (open) => open();
  const sessions = await start();
  await sessions.look(1);
  clock.now += 9_999;
  await sessions.look(1);
  assert.equal(terminals.live().length, 0);
  clock.now += 1;
  await sessions.look(1);
  assert.equal(terminals.live().length, 1);
  assert.equal(terminals.live()[0]?.labels["guild.session"], "2");
});

for (const delay of [0, 5_000]) {
  test(`the server dies after it asked for the terminal, which appears ${delay} ms after the next start: the bot keeps that one`, async (context) => {
    const { start, terminals, clock, rows } = await world(context);
    let appear = nothingAsked;
    terminals.onOpen = (open) => {
      appear = open;
      return never();
    };
    void (await start()).turnOn(1);
    while (!terminals.opened.length) await new Promise((resolve) => setImmediate(resolve));
    if (delay === 0) appear();
    const sessions = await start();
    await sessions.look(1);
    if (delay > 0) {
      clock.now += delay;
      appear();
      await sessions.look(1);
    }
    clock.now += minute;
    await sessions.look(1);
    assert.equal(terminals.live().length, 1);
    assert.equal(terminals.opened.length, 1);
    assert.deepEqual(rows("select id, address from session where ended_ms is null"), [[1, "t1"]]);
  });
}

test("a terminal that appears after its session ended is left over, blocks a second one and can be closed", async (context) => {
  const { start, terminals, clock } = await world(context);
  let appear = nothingAsked;
  terminals.onOpen = (open) => {
    appear = open;
    return Promise.reject(doubt());
  };
  const sessions = await start();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  terminals.onOpen = async (open) => open();
  await sessions.turnOff(1);
  clock.now += 10_000;
  await sessions.look(1);
  const address = appear();
  assert.deepEqual(await sessions.turnOn(1), { kind: "nameInUse", address: "t1" });
  assert.deepEqual(terminals.live().filter(sessions.isLeftOver).map(({ session }) => session.address), [address]);
  const { createdAtMilliseconds } = terminals.live()[0]?.session ?? assert.fail();
  assert.equal(await sessions.closeLeftOver({ address, createdAtMilliseconds: createdAtMilliseconds + 1 }), "notLeftOver");
  assert.equal(terminals.live().length, 1);
  assert.equal(await sessions.closeLeftOver({ address, createdAtMilliseconds }), "closed");
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  assert.deepEqual(terminals.live().filter(sessions.isLeftOver), []);
  assert.equal(await sessions.closeLeftOver(terminals.live()[0]?.session ?? assert.fail()), "notLeftOver");
  assert.equal(terminals.live().length, 1);
});

test("an answer that was lost is found by its label, without a second terminal", async (context) => {
  const { start, terminals, rows } = await world(context);
  terminals.onOpen = async (open) => {
    open();
    throw doubt();
  };
  const sessions = await start();
  await sessions.turnOn(1);
  assert.deepEqual(rows("select address from session"), [[null]]);
  await sessions.look(1);
  assert.deepEqual(rows("select address from session"), [["t1"]]);
  assert.equal(terminals.opened.length, 1);
});

test("a terminal that opened and couldn't be read keeps its session, whatever the error says", async (context) => {
  const { start, terminals, rows } = await world(context);
  const sessions = await start();
  terminals.failsRead = new TerminalsError("not_started", true);
  await sessions.turnOn(1);
  assert.deepEqual(rows("select address, ended_ms from session"), [[null, null]]);
  terminals.failsRead = null;
  await sessions.look(1);
  assert.deepEqual(rows("select address, ended_ms from session"), [["t1", null]]);
  assert.equal(terminals.opened.length, 1);
});

test("a terminal of someone else with the name of the bot is neither used nor closed", async (context) => {
  const { start, terminals, rows } = await world(context);
  const sessions = await start();
  const [[team]] = rows("select id from team") as [[string]];
  terminals.add({ name: `bot-${team.slice(0, 8)}-1` });
  assert.deepEqual(await sessions.turnOn(1), { kind: "nameInUse", address: "t1" });
  assert.deepEqual([terminals.opened, terminals.closed, rows("select count(*) from session")], [[], [], [[0]]]);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: null });
});

test("another agent in the folder stops the opening, and the answer says where it is", async (context) => {
  const { start, terminals, folder } = await world(context);
  const sessions = await start();
  const ant = join(folder, "ant");
  symlinkSync(ant, join(folder, "link"));
  const agents: Readonly<Record<string, Partial<Terminal>>> = {
    "in the folder": { directory: ant, command: ["droid", "x"] },
    "through a link": { directory: join(folder, "link"), command: ["droid", "x"] },
    "inside a shell": { directory: "/usr", foregroundProgram: "claude", foregroundDirectory: ant },
    "with a status": { directory: ant, status: idle },
    "in a folder inside it": { directory: join(ant, "inside"), command: ["claude", "x"] },
    "in a folder that contains it": { directory: folder, command: ["claude", "x"] },
    "through /tmp": { directory: ant.replace(/^\/private\//, "/"), command: ["claude", "x"] },
  };
  for (const [title, changes] of Object.entries(agents)) {
    const { session } = terminals.add(changes);
    const address = formatAddress(session.address);
    assert.deepEqual(await sessions.turnOn(1), { kind: "agentInFolder", address }, title);
    terminals.finish(address, crash);
  }
  terminals.add({ directory: ant, foregroundDirectory: ant });
  terminals.add({ directory: join(folder, "bay"), command: ["claude", "x"] });
  terminals.add({ directory: `${ant}-other`, command: ["claude", "x"] });
  terminals.add({ directory: ant, command: ["claude", "x"], session: { address: { machine: "away", terminal: "t1" }, createdAtMilliseconds: 1 } });
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
});

test("a bot that should be on waits for the other agent to leave, and says where it is", async (context) => {
  const { start, terminals, folder } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.finish("t1", crash);
  terminals.add({ directory: join(folder, "ant"), status: idle });
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "agentInFolder", address: "t2" } });
  terminals.finish("t2", crash);
  await sessions.look(1);
  assert.equal(terminals.live().length, 1);
  assert.deepEqual(sessions.stateOf(1, terminals.live()[0] ?? null), { kind: "starting" });
});

test("a folder that is gone, or that became a link, opens nothing", async (context) => {
  const { start, folder, terminals } = await world(context);
  const sessions = await start();
  renameSync(join(folder, "ant"), join(folder, "moved"));
  assert.deepEqual(await sessions.turnOn(1), { kind: "folderMissing" });
  symlinkSync(join(folder, "moved"), join(folder, "ant"));
  assert.deepEqual(await sessions.turnOn(1), { kind: "folderMissing" });
  assert.equal(terminals.opened.length, 0);
});

const ends: readonly { readonly title: string; readonly end: TerminalEnd; readonly opensAgain: boolean }[] = [
  { title: "/exit", end: { reason: "exited", exitCode: 0 }, opensAgain: false },
  { title: "hc kill", end: { reason: "killed", exitCode: 129 }, opensAgain: false },
  { title: "a killed program", end: { reason: "exited", exitCode: null }, opensAgain: true },
  { title: "SIGTERM of the machine", end: { reason: "exited", exitCode: 143 }, opensAgain: true },
  { title: "SIGHUP of the machine", end: { reason: "exited", exitCode: 129 }, opensAgain: true },
  { title: "hc server stop", end: { reason: "serverStopped", exitCode: 129 }, opensAgain: true },
  { title: "the death of hc", end: { reason: "serverDied", exitCode: null }, opensAgain: true },
  { title: "an error at the start", end: { reason: "exited", exitCode: 1 }, opensAgain: true },
  { title: "a reason that isn't known, with code 0", end: { reason: "unknown", exitCode: 0 }, opensAgain: true },
];
ends.forEach(({ title, end, opensAgain }) => {
  test(`after ${title}, the bot ${opensAgain ? "opens again" : "is off"}`, async (context) => {
    const { start, terminals, rows } = await world(context);
    const sessions = await start();
    await sessions.turnOn(1);
    terminals.finish("t1", end);
    await sessions.look(1);
    assert.equal(terminals.live().length, opensAgain ? 1 : 0);
    assert.deepEqual(rows("select is_on, off_reason from bot where id = 1"), [opensAgain ? [1, null] : [0, "terminal closed"]]);
    assert.deepEqual(rows("select count(*) from session where ended_ms is not null"), [[1]]);
  });
});

test("a bot that ends at once opens 3 times and stops, also with a restart in the middle, and the user can open it once more", async (context) => {
  const { start, terminals, clock, rows } = await world(context);
  let sessions = await start();
  await sessions.turnOn(1);
  for (const round of [1, 2, 3, 4, 5]) {
    terminals.live().forEach(({ session }) => terminals.finish(formatAddress(session.address), { reason: "exited", exitCode: 1 }));
    if (round === 2) sessions = await start();
    clock.now += minute;
    await sessions.look(1);
  }
  assert.equal(terminals.opened.length, 3);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "opened too often" });
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  terminals.finish("t4", { reason: "exited", exitCode: 1 });
  await sessions.look(1);
  assert.equal(terminals.opened.length, 4);
  assert.deepEqual(rows("select is_on from bot where id = 1"), [[0]]);
});

test("openings older than 10 minutes don't count", async (context) => {
  const { start, terminals, clock } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  while (clock.now < 1_000_000 + 25 * minute) {
    terminals.live().forEach(({ session }) => terminals.finish(formatAddress(session.address), crash));
    clock.now += 5 * minute;
    await sessions.look(1);
  }
  assert.equal(terminals.live().length, 1);
});

test("an opening that surely failed is tried 3 times", async (context) => {
  const { start, terminals, clock } = await world(context);
  terminals.onOpen = () => Promise.reject(new TerminalsError("spawn_failed", true));
  const sessions = await start();
  await sessions.turnOn(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "notOpened" } });
  for (const id of [1, 1, 1, 1]) await sessions.look(id);
  assert.equal(terminals.opened.length, 3);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "opened too often" });
  assert.equal(clock.now, 1_000_000);
});

test("an hc that doesn't answer ends no session and opens nothing", async (context) => {
  const { start, terminals, clock, rows } = await world(context);
  let sessions = await start();
  await sessions.turnOn(1);
  terminals.onOpen = () => Promise.reject(doubt());
  await sessions.turnOn(2);
  terminals.isReachable = false;
  sessions = await start();
  clock.now += 60 * minute;
  await assert.rejects(sessions.look(1));
  await assert.rejects(sessions.look(2));
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "terminalsUnavailable" } });
  assert.deepEqual(rows("select id, ended_ms from session"), [[1, null], [2, null]]);
  assert.equal(terminals.opened.length, 2);
});

test("an address with another date is another terminal: the session ends, and it isn't touched", async (context) => {
  const { start, terminals, rows } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.change("t1", { session: { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 5 }, name: "other", labels: {}, directory: "/usr" });
  await sessions.turnOff(1);
  assert.deepEqual(rows("select ended_ms from session"), [[1_000_000]]);
  assert.deepEqual(terminals.closed, []);
});

test("a terminal that lost the labels of its session isn't closed", async (context) => {
  const { start, terminals } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.change("t1", { labels: {} });
  await sessions.turnOff(1);
  assert.deepEqual(terminals.closed, []);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "notOurTerminal" } });
});

for (const action of ["turnOff", "remove"] as const) {
  test(`${action} while the terminal opens leaves none alive`, async (context) => {
    for (const loses of [false, true]) {
      const { start, terminals, clock, rows } = await world(context);
      const gate = Promise.withResolvers<void>();
      terminals.onOpen = async (open) => {
        await gate.promise;
        const address = open();
        if (loses) throw doubt();
        return address;
      };
      const sessions = await start();
      const opening = sessions.turnOn(1);
      const ending = sessions[action](1);
      gate.resolve();
      await Promise.all([opening, ending]);
      clock.now += minute;
      await sessions.look(1);
      assert.deepEqual(terminals.live(), []);
      assert.deepEqual(rows("select count(*) from session where ended_ms is null"), [[0]]);
      assert.deepEqual(terminals.closed, ["t1"]);
    }
  });
}

test("a terminal that doesn't close keeps its session, and the bot doesn't open beside it", async (context) => {
  const { start, terminals } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.ignoresClose = true;
  assert.equal(await sessions.turnOff(1), "turnedOff");
  assert.deepEqual(sessions.stateOf(1, null), { kind: "turningOff" });
  assert.deepEqual(await sessions.turnOn(1), { kind: "stillClosing" });
  assert.equal(await sessions.remove(1), "removing");
  terminals.ignoresClose = false;
  await sessions.look(1);
  assert.equal(sessions.stateOf(1, null), null);
});

const delivery = (state: string) => `
  insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1);
  insert into delivery (message, project, bot) values (1, 1, 1);
  insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 1);
  ${state === "waiting" ? "" : `update delivery set session = 1, mark = 'm', sending_ms = 1, state = '${state}'`}`;
const removals = { waiting: "cancelled", arrived: "interrupted", unconfirmed: "cancelled", sending: "cancelled" };
Object.entries(removals).forEach(([state, ending]) => {
  test(`a removal with a delivery in ${state} ends it as ${ending}, also after the death of the server`, async (context) => {
    const { start, terminals, clock, rows, write } = await world(context);
    let sessions = await start();
    await sessions.turnOn(1);
    write(delivery(state));
    terminals.isReachable = state === "sending";
    assert.equal(await sessions.remove(1), "removing");
    assert.deepEqual(terminals.closed, []);
    assert.deepEqual(await sessions.turnOn(1).catch(() => "hc doesn't answer"), state === "sending" ? { kind: "beingRemoved" } : "hc doesn't answer");
    assert.equal(await sessions.turnOff(1), "beingRemoved");
    terminals.isReachable = true;
    sessions = await start();
    clock.now += 10_000;
    await sessions.look(1);
    assert.deepEqual(rows("select state from delivery"), [[ending]]);
    assert.deepEqual(rows("select is_on, removed_ms is not null from bot where id = 1"), [[0, 1]]);
    assert.deepEqual(terminals.live(), []);
    assert.equal(await sessions.remove(1), "notFound");
  });
});

test("a bot goes back only to a conversation of its own that has a file", async (context) => {
  const { start, terminals, files, found, folder, clock } = await world(context);
  const sessions = await start();
  const reopened = async () => {
    const last = terminals.live().find(({ directory }) => directory === join(folder, "ant"));
    terminals.finish(formatAddress(last?.session.address ?? assert.fail()), crash);
    await sessions.look(1);
    return terminals.opened.at(-1)?.command.slice(1);
  };
  await sessions.turnOn(1);
  files.add(`${join(folder, "ant")} newest-of-the-folder`);
  assert.deepEqual(await reopened(), ["--session-id", "conversation-2"]);
  files.add(`${join(folder, "ant")} conversation-2`);
  files.add(`${join(folder, "ant")} after-clear`);
  Object.assign(found, { conversation: "after-clear", arrivedAtMilliseconds: clock.now + 1 });
  assert.equal((await sessions.followConversation(1, "mark", 0))?.conversation, "after-clear");
  assert.equal(found.last, "conversation-2");
  assert.deepEqual(await reopened(), ["--resume", "after-clear"]);
});

test("an old mark proves that its message arrived, and only a newer message changes the conversation, also after a restart", async (context) => {
  const { start, terminals, files, found, folder, clock, rows } = await world(context);
  let sessions = await start();
  await sessions.turnOn(1);
  const see = async (conversation: string, arrivedAtMilliseconds: number) => {
    files.add(`${join(folder, "ant")} ${conversation}`);
    Object.assign(found, { conversation, arrivedAtMilliseconds });
    assert.equal((await sessions.followConversation(1, "mark", 0))?.conversation, conversation);
    return rows("select conversation from session where ended_ms is null");
  };
  assert.deepEqual(await see("before-the-session", clock.now - 1), [["conversation-1"]]);
  assert.deepEqual(await see("first", clock.now + 1), [["first"]]);
  assert.deepEqual(await see("after-clear", clock.now + 3), [["after-clear"]]);
  assert.deepEqual(await see("first", clock.now + 1), [["after-clear"]]);
  assert.deepEqual(await see("after-clear", clock.now + 2), [["after-clear"]]);
  terminals.finish("t1", crash);
  sessions = await start();
  await sessions.look(1);
  assert.deepEqual(terminals.opened.at(-1)?.command.slice(1), ["--resume", "after-clear"]);
  assert.deepEqual(await see("first", clock.now + 2), [["after-clear"]]);
  assert.deepEqual(await see("later", clock.now + 4), [["later"]]);
});

test("the conversation of another bot is never saved", async (context) => {
  const { start, found, rows } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  await sessions.turnOn(2);
  found.conversation = "conversation-1";
  assert.equal(await sessions.followConversation(2, "mark", 0), null);
  assert.deepEqual(rows("select conversation from session order by id"), [["conversation-1"], ["conversation-2"]]);
});

test("the state of a bot comes from its session and its terminal", async (context) => {
  const { start, terminals, clock } = await world(context);
  const sessions = await start();
  const state = () => sessions.stateOf(1, terminals.live()[0] ?? null)?.kind;
  assert.equal(state(), "off");
  await sessions.turnOn(1);
  assert.equal(state(), "starting");
  clock.now += 89_999;
  assert.equal(state(), "starting");
  clock.now += 1;
  assert.equal(state(), "notStarted");
  terminals.change("t1", { status: { state: "blocked", program: "claude-code", blockedKind: "question", message: null } });
  assert.equal(state(), "asking");
  terminals.change("t1", { status: { state: "working", program: "claude-code", blockedKind: null, message: null } });
  assert.equal(state(), "starting");
  terminals.change("t1", { status: idle });
  assert.equal(state(), "ready");
  assert.equal(sessions.stateOf(1, null)?.kind, "opening");
  assert.equal(sessions.stateOf(9, null), null);
});

test("a bot that works in its first turn is ready once a message arrived in this session, and not one of before", async (context) => {
  const { start, terminals, clock, found, rows } = await world(context);
  const sessions = await start();
  const works = () => terminals.change(String(rows("select address from session where ended_ms is null").flat()[0]), { status: { state: "working", program: "claude-code", blockedKind: null, message: null } });
  const state = () => sessions.stateOf(1, terminals.live()[0] ?? null)?.kind;
  await sessions.turnOn(1);
  works();
  assert.equal(state(), "starting");
  found.conversation = "conversation-1";
  found.arrivedAtMilliseconds = clock.now + 1;
  await sessions.followConversation(1, "mark", 0);
  assert.equal(state(), "ready");
  clock.now += 10;
  terminals.finish("t1", crash);
  await sessions.look(1);
  works();
  assert.equal(state(), "starting");
});

test("a conversation that can't be read opens nothing, and the state says why, without its text", async (context) => {
  const { start, terminals, unreadable, folder } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.finish("t1", crash);
  unreadable.add(join(folder, "ant"));
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "conversationUnreadable" } });
  await sessions.turnOff(1);
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationUnreadable" });
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: null });
  unreadable.clear();
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  assert.equal(terminals.opened.length, 2);
});

test("the opening looks again for the file of the last conversation, also in the choice", async (context) => {
  const { start, looks, files, folder, terminals } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.finish("t1", crash);
  files.add(`${join(folder, "ant")} conversation-1`);
  await sessions.look(1);
  assert.deepEqual([looks.length > 0, looks.every((looksAgain) => looksAgain === true), terminals.opened.length], [true, true, 2]);
});

test("a failure that isn't known is shown until a look succeeds", async (context) => {
  const { start, terminals } = await world(context);
  const sessions = await start();
  await sessions.turnOn(1);
  Object.assign(terminals, { failsRead: new Error("SECRET") });
  await assert.rejects(sessions.look(1));
  assert.deepEqual(sessions.stateOf(1, terminals.live()[0] ?? null), { kind: "stuck", problem: { kind: "unexpected" } });
  terminals.failsRead = null;
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, terminals.live()[0] ?? null), { kind: "starting" });
});

test("hc that answers again takes the failure away, also while the terminal is still looked for", async (context) => {
  const { start, terminals } = await world(context);
  terminals.onOpen = () => Promise.reject(doubt());
  const sessions = await start();
  await sessions.turnOn(1);
  terminals.isReachable = false;
  await assert.rejects(sessions.look(1));
  assert.equal(sessions.stateOf(1, null)?.kind, "stuck");
  terminals.isReachable = true;
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "opening" });
});

test("each bot has its own turn, so a slow one doesn't stop the other", async (context) => {
  const { start, terminals, folder } = await world(context);
  mkdirSync(join(folder, "more"));
  const sessions = await start();
  terminals.onOpen = never;
  void sessions.turnOn(1);
  while (!terminals.opened.length) await new Promise((resolve) => setImmediate(resolve));
  terminals.onOpen = async (open) => open();
  assert.deepEqual(await sessions.turnOn(2), { kind: "turnedOn" });
});
