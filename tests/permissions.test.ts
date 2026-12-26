import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createClaudePermissions } from "../server/adapters/claude/permission.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { createCallers, type Caller } from "../server/core/team/callers.ts";
import { createPermissions } from "../server/core/team/permissions.ts";

const hook = "exec '/t/bin/guild' permission";
const generic = "permission prompt";
const direct: Caller = { bot: 1, session: 7, isDirect: true };
const bash = (command: string, fields: object = {}, more: object = {}) =>
  JSON.stringify({ session_id: "s", cwd: "/work/maple", hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command, ...fields }, ...more });

async function settled(): Promise<void> {
  for (let count = 0; count < 5; count += 1) await turn();
}

function world(isCalm = true) {
  let now = 1000;
  let changes = 0;
  let requests = 0;
  let session: number | null = 7;
  let caller: Caller | null = direct;
  let fails = false;
  let callersFail = false;
  let isDatabaseBroken = false;
  let created = 10;
  let status: { state: string; blockedKind: string | null; message: string | null; at: number } = { state: "working", blockedKind: null, message: null, at: 900 };
  let listed = { ...status };
  const timers: { run: () => void; at: number }[] = [];
  const errors: unknown[] = [];
  const address = { machine: null, terminal: "t1" };
  const terminalWith = ({ at, ...reported }: typeof status) => ({ session: { address, createdAtMilliseconds: created }, isLive: true, command: ["claude"], status: { ...reported, program: "claude-code" }, statusChangedAtMilliseconds: at }) as unknown as Terminal;
  const permissions = createPermissions({
    readers: new Map([["claude", createClaudePermissions(["claude"], hook)]]),
    isOn: true,
    questions: { arrive: () => assert.fail("no question"), hungUp: () => undefined },
    sessions: { bot: () => {
      if (isDatabaseBroken) throw new Error("database disk image is malformed");
      return { agent: "claude", session: session === null ? null : { id: session, terminal: { address, createdAtMilliseconds: 10 } } } as never;
    } },
    terminals: { read: async () => (fails ? Promise.reject(new Error("no answer")) : terminalWith(status)) },
    listed: () => [terminalWith(listed)],
    newRequest: () => `request-${(requests += 1)}`,
    now: () => now,
    after: (milliseconds, run) => {
      const timer = { run, at: now + milliseconds };
      timers.push(timer);
      return () => void timers.splice(timers.indexOf(timer), 1);
    },
    onChange: () => void (changes += 1),
    onError: (error) => void errors.push(error),
  });
  if (isCalm) permissions.terminalsChanged();
  const say = async (state: string, message: string | null = null) => {
    now += 10;
    status = { state, blockedKind: state === "blocked" ? "permission" : null, message, at: now };
    listed = status;
    permissions.terminalsChanged();
    await settled();
  };
  const ask = async (input: string | null, by: Caller | null = direct) => {
    now += 10;
    caller = by;
    const replies: unknown[] = [];
    const hangUp = permissions.ask(callersFail ? Promise.reject(new Error("no answer")) : Promise.resolve(caller), input, (decision) => void replies.push(decision));
    await settled();
    return { replies, hangUp };
  };
  const view = () => permissions.viewOf(1, session, "claude", null);
  return {
    permissions,
    say,
    ask,
    view,
    errors,
    answer: (decision: "allow" | "deny", request = view().open?.request ?? "", input = permissions.textOf(1, request)?.input ?? "") => permissions.answer(1, request, input, decision),
    where: () => {
      const answer = view().open?.answer;
      return answer?.kind === "terminal" ? answer.reason : (answer?.kind ?? null);
    },
    pass: async (milliseconds: number) => {
      now += milliseconds;
      timers.filter(({ at }) => at <= now).forEach((timer) => {
        timers.splice(timers.indexOf(timer), 1);
        timer.run();
      });
      await settled();
    },
    failReadings: (value: boolean) => void (fails = value),
    breakDatabase: (value: boolean) => void (isDatabaseBroken = value),
    failCallers: (value: boolean) => void (callersFail = value),
    changeSession: (id: number) => void (session = id),
    reuseAddress: () => void (created = 20),
    // The reading of the terminal is newer than the list.
    sayOnlyToReadings: (message: string) => void (status = { state: "blocked", blockedKind: "permission", message, at: (now += 10) }),
    endSession: async () => {
      session = 8;
      permissions.terminalsChanged();
      await settled();
    },
    changes: () => changes,
  };
}

const opened = async (command = "touch a", message = `approve Bash: ${command}`, input = bash(command)) => {
  const place = world();
  await place.say("blocked", message);
  return { ...place, hook: await place.ask(input) };
};

test("a command is shown whole, and a yes or a no reaches its hook once", async () => {
  for (const decision of ["allow", "deny"] as const) {
    const command = "printf 'a\u202e'\n  touch b";
    const input = bash(command, { description: "Says it", run_in_background: true, dangerouslyDisableSandbox: true, timeout: 5000 });
    const place = await opened(command, generic, input);
    const { open, last } = place.view();
    assert.deepEqual([open?.asks, open?.tool, open?.answer, last], ["command", null, { kind: "here" }, null]);
    assert.ok(!JSON.stringify(place.view()).includes("touch"));
    const request = open?.request ?? "";
    assert.deepEqual(place.permissions.textOf(1, request), { request, input, command, folder: "/work/maple", description: "Says it", isInBackground: true, isOutsideSandbox: true, timeLimitMilliseconds: 5000 });
    assert.deepEqual(place.answer(decision, request, input), { kind: "sent" });
    assert.equal(place.where(), "sent");
    assert.deepEqual(place.answer("allow", request, input), { kind: "alreadyAnswered", decision });
    assert.equal(place.permissions.textOf(1, request), null);
    await place.say("working");
    assert.deepEqual([place.view().open, place.view().last?.how], [null, decision === "allow" ? "allowed" : "denied"]);
    assert.deepEqual(place.answer("allow", request, input), { kind: "alreadyAnswered", decision });
    assert.deepEqual(place.hook.replies, [decision]);
  }
});

test("another request, another input or another bot gets no answer", async () => {
  const place = await opened();
  assert.deepEqual(place.answer("allow", "request-9", bash("touch a")), { kind: "closed" });
  assert.deepEqual(place.answer("allow", "request-1", `${bash("touch a")} `), { kind: "anotherInput" });
  assert.deepEqual(place.permissions.answer(2, "request-1", bash("touch a"), "allow"), { kind: "closed" });
  assert.equal(place.permissions.textOf(2, "request-1"), null);
  assert.deepEqual(place.hook.replies, []);
});

test("the buttons wait for a question that hc shows in a reading that began after the request", async () => {
  const place = world();
  const { replies } = await place.ask(bash("touch a"));
  assert.equal(place.view().open, null);
  assert.deepEqual(place.answer("allow", "request-1", bash("touch a")), { kind: "closed" });
  await place.say("blocked", "approve Bash: touch a");
  assert.equal(place.where(), "here");
  assert.deepEqual(replies, []);
  const early = await opened();
  assert.equal(early.where(), "here");
});

test("only what this page can prove and show has buttons, and the hook of the rest ends at once", async () => {
  const cases: readonly [string, string | null, Caller, string, string | null, string][] = [
    ["not direct", bash("touch a"), { ...direct, isDirect: false }, "notProved", null, "command"],
    ["edit", JSON.stringify({ hook_event_name: "PermissionRequest", cwd: "/w", tool_name: "Edit", tool_input: { file_path: "x" } }), direct, "notACommand", "Edit", "other"],
    ["subagent", bash("touch a", {}, { agent_id: "a1" }), direct, "subagent", "Bash", "other"],
    ["kind of subagent", bash("touch a", {}, { agent_type: "general" }), direct, "subagent", "Bash", "other"],
    ["unknown field", bash("touch a", { later: true }), direct, "unknownField", "Bash", "command"],
    ["wrong type", bash("touch a", { run_in_background: "yes" }), direct, "unreadable", "Bash", "other"],
    ["no command", bash(" "), direct, "unreadable", "Bash", "other"],
    ["no folder", bash("touch a", {}, { cwd: "" }), direct, "unreadable", "Bash", "other"],
    ["another event", bash("touch a", {}, { hook_event_name: "PreToolUse" }), direct, "unreadable", "Bash", "other"],
    ["not JSON", "{", direct, "unreadable", null, "other"],
    ["long", bash(`touch ${"é".repeat(33 * 1024)}`), direct, "tooLong", null, "command"],
    ["too long for the socket", null, direct, "tooLong", null, "other"],
  ];
  for (const [name, input, caller, reason, tool, asks] of cases) {
    const place = world();
    const { replies } = await place.ask(input, caller);
    assert.deepEqual(replies, [null], name);
    await place.say("blocked", generic);
    assert.deepEqual([place.where(), place.view().open?.tool, place.view().open?.asks], [reason, tool, asks], name);
    assert.equal(place.permissions.textOf(1, "request-1"), null, name);
    assert.deepEqual(place.answer("allow", "request-1", input ?? ""), { kind: "closed" }, name);
  }
});

test("a process that isn't of a bot gets no decision and leaves nothing", async () => {
  const place = world();
  await place.say("blocked", generic);
  assert.deepEqual((await place.ask(bash("touch a"), null)).replies, [null]);
  assert.equal(place.view().open, null);
});

test("a question about another command takes the buttons away, and the same one keeps them", async () => {
  const cases: readonly [string, string, string][] = [
    ["touch a", "approve Bash: touch a", "here"],
    ["touch a\n\ttouch  b", "approve Bash: touch a touch b", "here"],
    ["touch a b", "approve Bash: touch a", "here"],
    ["touch shown", "approve Bash: touch real", "anotherRequest"],
    ["touch a", "approve Bash: touch a b", "anotherRequest"],
    ["touch a", "approve Bash: ", "anotherRequest"],
    ["touch a", "approve Write: touch a", "anotherRequest"],
    ["touch a", generic, "here"],
  ];
  for (const [command, message, where] of cases) {
    const place = await opened(command, message);
    assert.equal(place.where(), where, `${command} | ${message}`);
    assert.deepEqual(place.hook.replies, where === "here" ? [] : [null]);
  }
});

test("a request that comes while another is open has no buttons when hc doesn't say the command", async () => {
  const place = await opened("touch real", generic);
  const second = await place.ask(bash("touch shown"));
  assert.deepEqual([place.hook.replies, second.replies], [[null], [null]]);
  assert.deepEqual([place.where(), place.view().last], ["anotherRequest", { request: "request-1", closedAtMilliseconds: place.view().last?.closedAtMilliseconds, how: "notKnown" }]);
  const short = await opened("touch real");
  await short.ask(bash("touch shown"));
  assert.equal(short.where(), "anotherRequest");
  assert.deepEqual(short.answer("allow", "request-1", bash("touch real")), { kind: "closed" });
});

test("three commands of one turn come one after the other, and each has its own answer", async () => {
  const place = world();
  for (const [index, command] of ["touch one", "touch two", "touch three"].entries()) {
    await place.say("blocked", generic);
    const { replies } = await place.ask(bash(command));
    assert.equal(place.where(), "here", command);
    assert.equal(place.view().open?.request, `request-${index + 1}`);
    assert.deepEqual(place.answer("allow"), { kind: "sent" });
    assert.deepEqual(replies, ["allow"]);
    await place.say("working");
  }
});

test("the question of an answered request isn't of the next one", async () => {
  const place = await opened("touch one", generic);
  place.answer("allow");
  await place.ask(bash("touch two"));
  assert.equal(place.view().open, null);
  await place.say("blocked", generic);
  assert.equal(place.where(), "here");
});

test("an old list doesn't close a request that a newer reading showed", async () => {
  const place = world();
  place.sayOnlyToReadings(generic);
  await place.ask(bash("touch a"));
  place.permissions.terminalsChanged();
  assert.equal(place.where(), "here");
});

test("another question closes the request, also without a state between them", async () => {
  const place = await opened("touch a", generic);
  await place.say("blocked", generic);
  assert.deepEqual([place.view().open, place.view().last?.how], [null, "notKnown"]);
});

test("a yes in the terminal, a no and a hook that ended before are told apart, and none is an answer", async () => {
  const yes = await opened();
  await yes.say("working");
  assert.equal(yes.view().last?.how, "notKnown");
  await yes.pass(500);
  assert.deepEqual([yes.view().last?.how, yes.hook.replies], ["answeredInTerminal", [null]]);
  assert.deepEqual(yes.answer("allow", "request-1", bash("touch a")), { kind: "closed" });

  const no = await opened();
  await no.say("working");
  no.hook.hangUp();
  await no.pass(500);
  assert.deepEqual([no.view().last?.how, no.hook.replies], ["deniedOrStoppedInTerminal", []]);

  const stopped = await opened();
  stopped.hook.hangUp();
  await stopped.say("idle");
  assert.equal(stopped.view().last?.how, "deniedOrStoppedInTerminal");
});

test("when the wait ends, the question stays in the terminal, and nobody says how it closed", async () => {
  const place = await opened();
  place.hook.hangUp();
  assert.equal(place.where(), "waitEnded");
  assert.deepEqual(place.answer("allow", "request-1", bash("touch a")), { kind: "closed" });
  await place.pass(5000);
  await place.say("working");
  assert.equal(place.view().last?.how, "notKnown");
});

test("the end of the session closes its request without a decision", async () => {
  const place = await opened();
  await place.endSession();
  assert.deepEqual([place.view().open, place.view().last, place.hook.replies], [null, null, [null]]);
  assert.deepEqual(place.answer("allow", "request-1", bash("touch a")), { kind: "closed" });
});

test("a change of a terminal while the database can't be read answers no request, and the next one follows it", async () => {
  const { permissions, changeSession, breakDatabase, hook: { replies }, errors, view } = await opened();
  changeSession(8);
  breakDatabase(true);
  permissions.terminalsChanged();
  assert.deepEqual([errors.map(String), replies], [["Error: database disk image is malformed"], []]);
  breakDatabase(false);
  permissions.terminalsChanged();
  assert.deepEqual([errors.length, replies, view().open], [1, [null], null]);
});

test("a hook that ends before hc shows its question leaves nothing", async () => {
  const place = world();
  const { hangUp } = await place.ask(bash("touch a"));
  hangUp();
  await place.say("blocked", generic);
  assert.deepEqual([place.view().open, place.view().last], [null, null]);
});

test("a question that can still come from an earlier request takes the buttons away, until hc shows one and leaves it", async () => {
  const earlier: Readonly<Record<string, (place: ReturnType<typeof world>) => Promise<unknown>>> = {
    "only for the terminal": (place) => place.ask(bash("touch a"), { ...direct, isDirect: false }),
    "replaced by one that hung up": async (place) => {
      await place.ask(bash("touch a"));
      (await place.ask(bash("touch b"))).hangUp();
    },
    "of a bot that wasn't found": async (place) => {
      place.failCallers(true);
      assert.deepEqual((await place.ask(bash("touch a"))).replies, [null]);
      place.failCallers(false);
    },
  };
  for (const [name, ask] of Object.entries(earlier)) {
    const place = world();
    await ask(place);
    await place.say("working");
    await place.say("blocked", generic);
    await place.ask(bash("touch c"));
    assert.equal(place.where(), "anotherRequest", name);
    await place.say("working");
    await place.say("blocked", generic);
    await place.ask(bash("touch d"));
    assert.equal(place.where(), "here", name);
  }
});

test("after a start, a question from before takes the buttons away until hc leaves it", async () => {
  const place = world(false);
  await place.say("blocked", generic);
  await place.ask(bash("touch a"));
  assert.equal(place.where(), "anotherRequest");
});

test("the second click gets the first answer also when another request came between them", async () => {
  const place = await opened();
  assert.deepEqual(place.answer("deny"), { kind: "sent" });
  await place.ask(bash("touch b"));
  assert.deepEqual(place.answer("allow", "request-1", bash("touch a")), { kind: "alreadyAnswered", decision: "deny" });
});

test("another session gets no answer, also before the terminals change, and its request ends the old one", async () => {
  const place = await opened();
  place.changeSession(8);
  assert.deepEqual(place.answer("allow", "request-1", bash("touch a")), { kind: "closed" });
  await place.ask(bash("touch b"), { ...direct, session: 8 });
  assert.deepEqual(place.hook.replies, [null]);
});

test("a reading of another terminal shows nothing", async () => {
  const place = world();
  await place.say("blocked", generic);
  place.reuseAddress();
  await place.ask(bash("touch a"));
  assert.equal(place.view().open, null);
});

test("many changes during a failure don't start many readings", async () => {
  const place = world();
  place.failReadings(true);
  await place.ask(bash("touch a"));
  for (let count = 0; count < 5; count += 1) await place.say("blocked", generic);
  assert.equal(place.errors.length, 1);
  await place.pass(1000);
  assert.equal(place.errors.length, 2);
});

test("a reading that fails is tried again, and shows no buttons until then", async () => {
  const place = world();
  await place.say("blocked", generic);
  place.failReadings(true);
  const { replies } = await place.ask(bash("touch a"));
  assert.deepEqual([place.view().open, place.errors.length], [null, 1]);
  place.failReadings(false);
  await place.pass(1000);
  assert.deepEqual([place.where(), replies], ["here", []]);
});

test("the page knows where each bot asks", () => {
  const { placeOf } = createClaudePermissions(["claude"], hook);
  const command = createClaude(["claude"], hook).beginCommand("one");
  assert.deepEqual([placeOf(null), placeOf(command), placeOf(["claude", "--session-id", "one"])], ["here", "here", "afterReopening"]);
  for (const own of [["claude", "--settings", "x"], ["claude", "--settings=x"]]) assert.equal(createClaudePermissions(own, hook).placeOf(null), "ownSettings");
  assert.deepEqual(world().permissions.viewOf(1, 7, "droid", null), { place: "off", open: null, last: null });
});

test("the hook is only in the two commands that open a bot, and never beside the settings of the user", () => {
  const settings = JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [{ type: "command", command: hook, timeout: 3600 }] }] } });
  const agent = createClaude(["claude"], hook);
  assert.deepEqual(agent.beginCommand("one"), ["claude", "--settings", settings, "--session-id", "one"]);
  assert.deepEqual(agent.resumeCommand("one"), ["claude", "--settings", settings, "--resume", "one"]);
  assert.deepEqual(agent.startCommand("hi"), ["claude", "hi"]);
  assert.deepEqual(createClaude(["claude"]).beginCommand("one"), ["claude", "--session-id", "one"]);
  assert.deepEqual(createClaude(["claude", "--settings", "x"], hook).beginCommand("one"), ["claude", "--settings", "x", "--session-id", "one"]);
});

test("only a process that the program of the terminal started itself is direct", async () => {
  const session = { id: 7, terminal: { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 10 } };
  const callerWith = (line: readonly number[]) =>
    createCallers({
      sessions: { bots: () => [1], bot: () => ({ session }) as never },
      terminals: { read: async () => ({ session: session.terminal, isLive: true, processId: 40 }) as unknown as Terminal },
    })(line);
  assert.deepEqual([await callerWith([50, 40, 1]), await callerWith([50, 45, 40, 1]), await callerWith([50, 1])], [{ bot: 1, session: 7, isDirect: true }, { bot: 1, session: 7, isDirect: false }, null]);
});

const openOf = (bot: number) => ({ id: bot + 6, terminal: { address: { machine: null, terminal: `t${bot}` }, createdAtMilliseconds: 10 } });

const callerOfTwo = (line: readonly number[]) =>
  createCallers({
    sessions: { bots: () => [2, 1], bot: (bot: number) => ({ session: openOf(bot) }) as never },
    terminals: { read: async (address) => ({ session: openOf(address.terminal === "t1" ? 1 : 2).terminal, isLive: true, processId: address.terminal === "t1" ? 40 : 60 }) as unknown as Terminal },
  })(line);

test("a process that opens another hc speaks as the bot that started it, then as nobody, and never as another bot", async () => {
  // 40 is the program of the first bot, and 20 is the hc of the team, the parent of both. 48 is the new hc, and 45 the command that opened it.
  assert.deepEqual([await callerOfTwo([50, 48, 45, 40, 20]), await callerOfTwo([50, 48])], [{ bot: 1, session: 7, isDirect: false }, null]);
  // The program of a bot that was started by another bot speaks as itself, whichever of them comes first in the team.
  assert.deepEqual([(await callerOfTwo([50, 60, 48, 45, 40, 20]))?.bot, (await callerOfTwo([50, 40, 48, 45, 60, 20]))?.bot], [2, 1]);
});
