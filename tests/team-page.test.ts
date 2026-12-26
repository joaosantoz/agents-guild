import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView } from "../contract/state.ts";
import type { BotProblem, BotState, BotView } from "../contract/team.ts";
import { rowsOf } from "../web/agents/rows.ts";
import { changeBot, closeLeftOver, closeOldTerminal, createBot, saveDetails } from "../web/team/requests.ts";
import { openOrders, openTerminals, stillRefused, type Refused } from "../web/team/refused.ts";
import { botText, botWarning, canRemove, canTurnOff, canTurnOn, instructionsText, interruptionText, oldTerminalQuestion, isProblem } from "../web/team/text.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = 100_000_000;
const agent: AgentView = {
  address: "t1", createdAtMilliseconds: now, machine: null, isReachable: true, agent: "claude", title: "Example", hasReportedStatus: true, status: "working", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: now, noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 1, location: null, repository: null, branch: null,
};
const bot = (state: BotState): BotView => ({ id: 1, project: 1, name: "ant", agent: "claude", folder: "/work/ant", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state, address: "t1", background: { kind: "notKnown" }, model: noModel, ...nothingSaid, oldTerminal: null });
const rowOf = (changes: Partial<AgentView>) => rowsOf([{ ...agent, ...changes }], new Map(), now + 10_000)[0] ?? assert.fail();
const shown = (state: BotState, row: ReturnType<typeof rowOf> | null = null) => {
  const { text, reason, address } = botText(bot(state), row);
  return [text, reason, address];
};

test("each state of a bot has its words and its buttons", () => {
  const cases: readonly (readonly [BotState, string, string | null, string])[] = [
    [{ kind: "off", reason: null }, "Off", null, "turn on, remove"],
    [{ kind: "off", reason: "terminal closed" }, "Off", "Its terminal was closed.", "turn on, remove"],
    [{ kind: "off", reason: "opened too often" }, "Off", "Its agent ended, or couldn't open, 3 times in 10 minutes, so the app stopped opening it. Check that it is installed.", "turn on, remove"],
    [{ kind: "off", reason: "conversation not chosen" }, "Off", "Its folder has old conversations. Choose one, or begin a new one.", "turn on, remove"],
    [{ kind: "removing" }, "Being removed", null, ""],
    [{ kind: "turningOff" }, "Turning off", null, "remove"],
    [{ kind: "waiting" }, "Turning on", null, "turn off, remove"],
    [{ kind: "opening" }, "Opening its terminal", null, "turn off, remove"],
    [{ kind: "starting" }, "Starting", null, "turn off, remove"],
    [{ kind: "notStarted" }, "Didn't start", "Open its terminal to see why.", "turn off, remove"],
    [{ kind: "asking" }, "Needs you", "Answer in its terminal.", "turn off, remove"],
    [{ kind: "asking", question: "folderTrust" }, "Needs you", "It asks if you trust its folder. Answer in its terminal.", "turn off, remove"],
    [{ kind: "asking", question: "login" }, "Needs you", "It asks for a login. Answer in its terminal.", "turn off, remove"],
    [{ kind: "ready" }, "On", null, "turn off, remove"],
    [{ kind: "stuck", problem: { kind: "notOpened" } }, "Has a problem", "Its terminal didn't open. Check that its agent is installed.", "turn off, remove"],
  ];
  cases.forEach(([state, text, reason, buttons]) => {
    const view = bot(state);
    const offered = [canTurnOn(view) && "turn on", canTurnOff(view) && "turn off", canRemove(view) && "remove"].filter(Boolean).join(", ");
    assert.deepEqual([...shown(state), offered], [text, reason, null, buttons]);
  });
});

test("each problem says what happened, and where the other terminal is", () => {
  const cases: readonly (readonly [BotProblem, RegExp])[] = [
    [{ kind: "folderMissing" }, /folder isn't there/],
    [{ kind: "conversationUnreadable" }, /conversation can't be read/],
    [{ kind: "notOpened" }, /didn't open/],
    [{ kind: "agentNotConfigured" }, /isn't in the configuration/],
    [{ kind: "notOurTerminal" }, /Close it yourself/],
    [{ kind: "terminalsUnavailable" }, /didn't answer/],
    [{ kind: "unexpected" }, /failed in the server/],
    [{ kind: "agentInFolder", address: "t7" }, /Another agent is open in its folder/],
    [{ kind: "oldTerminal", address: "t7" }, /old terminal is still open/],
    [{ kind: "nameInUse", address: "t7" }, /has the name/],
  ];
  cases.forEach(([problem, reason]) => {
    const [, text, address] = shown({ kind: "stuck", problem });
    assert.match(String(text), reason);
    assert.equal(address, "address" in problem ? "t7" : null);
  });
});

test("a bot that is ready shows what its agent is doing", () => {
  assert.deepEqual(shown({ kind: "ready" }, rowOf({})), ["Working", null, null]);
  assert.deepEqual(shown({ kind: "ready" }, rowOf({ status: "blocked", blockedKind: "permission", statusMessage: "Run the tests?" })), ["Needs you: permission", "Run the tests?", null]);
  assert.deepEqual(shown({ kind: "starting" }, rowOf({})), ["Working", null, null]);
  assert.deepEqual(shown({ kind: "starting" }, rowOf({ hasReportedStatus: false, status: null })), ["Starting", null, null]);
  assert.deepEqual(shown({ kind: "asking" }, rowOf({ status: "blocked", blockedKind: "permission" })), ["Needs you: permission", "Answer in its terminal.", null]);
});

test("the confirmation says if an agent will be interrupted, or that the app doesn't know", () => {
  assert.match(String(interruptionText(rowOf({}), true)), /is working now, and will be interrupted/);
  assert.match(String(interruptionText(rowOf({ status: "blocked" }), true)), /waiting for your answer/);
  assert.match(String(interruptionText(rowOf({ status: null }), true)), /doesn't know/);
  assert.match(String(interruptionText(rowOf({ status: "idle" }), false)), /doesn't know/);
  assert.equal(interruptionText(rowOf({ status: "idle" }), true), null);
  assert.equal(interruptionText(null, true), null);
});

test("the question about an old terminal names the bot, the terminal and a turn, and says what happens next", () => {
  const { title, text } = oldTerminalQuestion(bot({ kind: "stuck", problem: { kind: "oldTerminal", address: "t7" } }), "t7");
  assert.match(title, /old terminal of ant/);
  assert.match(text, /terminal t7 .*turn may still be running.*ant turns on by itself/);
  assert.match(oldTerminalQuestion(bot({ kind: "off", reason: null }), "t7").text, /ant stays off/);
});

const refused = (address: string | null): Refused => ({ key: "bot 1", refusal: { code: "agent_in_folder", message: "Example.", address }, wasOpen: false });
const lastOf = (address: string | null, seen: readonly (readonly [readonly string[], boolean])[]) => seen.reduce<Refused | null>((last, [open, areLive]) => last && stillRefused(last, new Set(open), new Set(), areLive), refused(address));

test("a refusal leaves when its terminal closes, and only then", () => {
  assert.equal(lastOf("t7", [[["t7"], true], [[], true]]), null);
  assert.ok(lastOf("t7", [[["t7"], true], [["t7", "t8"], true]]));
  assert.ok(lastOf("t7", [[[], true], [[], true]]), "a terminal that the page never saw");
  assert.ok(lastOf("t7", [[["t7"], true], [[], false]]), "the terminals aren't known");
  assert.equal(lastOf("t7", [[["t7"], true], [[], false], [[], true]]), null);
  assert.ok(lastOf(null, [[["t7"], true], [[], true]]));
});

test("a refusal that didn't change is the same one, so the page doesn't look again", () => {
  const seen = { ...refused("t7"), wasOpen: true };
  assert.equal(stillRefused(seen, new Set(["t7"]), new Set(), true), seen);
});

test("the open terminals are the ones of the agents and the old ones of the bots", () => {
  const old = { ...bot({ kind: "ready" }), oldTerminal: { address: "t7", createdAtMilliseconds: 1, restoredAtMilliseconds: 2 } };
  assert.deepEqual([...openTerminals([rowOf({})], [old, bot({ kind: "ready" })])], [rowOf({}).address, "t7"]);
});

test("a lost answer to Keep it off leaves when its order doesn't keep the bot off anymore", () => {
  const lost: Refused = { ...refused(null), refusal: { ...refused(null).refusal, order: 4 } };
  const off = bot({ kind: "off", reason: "stopped by a bot", stoppedBy: { order: 4, bot: 2, name: "bay", reason: "It loops", atMilliseconds: 1 } });
  assert.equal(stillRefused(lost, new Set(), openOrders([off]), true), lost);
  assert.equal(stillRefused(lost, new Set(), openOrders([bot({ kind: "off", reason: null })]), false), null);
});

test("the page says when the instructions of a new bot weren't written", () => {
  assert.equal(instructionsText("ant", "written"), null);
  assert.match(String(instructionsText("ant", "kept")), /^ant was created\. .*didn't change them/);
  assert.match(String(instructionsText("ant", "failed")), /^ant was created\. .*couldn't write/);
});

function server(...answers: readonly (Response | Error)[]) {
  const asked: unknown[] = [];
  const left = [...answers];
  const ask = async (path: string, body?: unknown) => {
    asked.push([path, body]);
    const answer = left.shift();
    if (answer instanceof Error || !answer) throw answer;
    return answer;
  };
  return { ask, asked };
}
const empty = () => new Response(null, { status: 204 });
const refusal = (code: string, address?: string) => Response.json({ error: { code, message: "Example.", address } }, { status: 409 });

test("a request says what the server refused, and a lost answer asks to look first", async () => {
  const { ask, asked } = server(refusal("agent_in_folder", "t7"), new Error("lost"), empty(), Response.json({ id: 3, instructions: "kept" }));
  assert.deepEqual(await changeBot(ask, 1, "start"), { kind: "refused", refusal: { code: "agent_in_folder", message: "Example.", address: "t7" } });
  const lost = await changeBot(ask, 1, "stop");
  assert.match(lost.kind === "refused" ? lost.refusal.message : "", /Look at the team before/);
  assert.deepEqual(await closeLeftOver(ask, { address: "t2", createdAtMilliseconds: 5 }), { kind: "done", answer: null });
  assert.deepEqual(asked, [["/api/team/bots/1/start", {}], ["/api/team/bots/1/stop", {}], ["/api/team/left-over/close", { address: "t2", createdAtMilliseconds: 5 }]]);
  const request = { project: 1, name: "ant", agent: "claude", folder: "/work/ant", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, reusesFolder: false };
  assert.deepEqual(await createBot(ask, request), { kind: "done", answer: { id: 3, instructions: "kept" } });
});

test("the request to close an old terminal has the bot and the terminal that the user saw", async () => {
  const { ask, asked } = server(empty());
  await closeOldTerminal(ask, 4, { address: "t7", createdAtMilliseconds: 5 });
  assert.deepEqual(asked, [["/api/team/bots/4/close-old-terminal", { address: "t7", createdAtMilliseconds: 5 }]]);
});

test("only what changed in the details is sent, and a refused name leaves the description", async () => {
  const before = { name: "ant", description: "" };
  const cases = [
    { after: before, answers: [], paths: [] },
    { after: { name: "bay", description: "" }, answers: [empty()], paths: ["/api/team/bots/1/rename"] },
    { after: { name: "ant", description: "writes" }, answers: [empty()], paths: ["/api/team/bots/1/describe"] },
    { after: { name: "bay", description: "writes" }, answers: [empty(), empty()], paths: ["/api/team/bots/1/rename", "/api/team/bots/1/describe"] },
    { after: { name: "bay", description: "writes" }, answers: [refusal("name_taken")], paths: ["/api/team/bots/1/rename"] },
  ];
  for (const { after, answers, paths } of cases) {
    const { ask, asked } = server(...answers);
    await saveDetails(ask, 1, before, after, 6);
    assert.deepEqual(asked.map((item) => (item as readonly unknown[])[0]), paths);
    for (const [path, body] of asked as readonly (readonly [string, unknown])[]) if (path.endsWith("/describe")) assert.deepEqual(body, { description: "writes", version: 6 });
  }
});

test("without the connection to hc, a bot that may have a terminal says that nobody knows if it works", () => {
  const unseen: BotView = { ...bot({ kind: "opening" }), address: null };
  assert.match(String(botWarning(unseen, [], false)), /doesn't know/);
  assert.equal(botWarning({ ...unseen, state: { kind: "off", reason: null } }, [], false), null);
  assert.equal(botWarning(unseen, [], true), null);
  assert.match(String(botWarning(bot({ kind: "ready" }), [rowOf({})], true)), /will be interrupted/);
});

const isShownAsProblem = (state: BotState) => isProblem(botText(bot(state), null));

test("what a bot that needs the user says isn't a problem", () => {
  assert.equal(isShownAsProblem({ kind: "asking" }), false);
  assert.equal(isShownAsProblem({ kind: "notStarted" }), true);
  assert.equal(isShownAsProblem({ kind: "stuck", problem: { kind: "folderMissing" } }), true);
});
