import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView, ApplicationState, WorkspaceView } from "../contract/state.ts";
import { attentionText, elapsedText, receivedTimes, rowsOf } from "../web/agents/rows.ts";
import { keyOf, saveSeenTurns, storedTurns } from "../web/agents/seen.ts";
import { followServer, type Connection, type ServerOptions } from "../web/connection.ts";
import { noticesOf } from "../web/notices.ts";
import { isToldOutside } from "../web/refused.ts";
import { takeToken } from "../web/token.ts";
import { turnOff, turnOn } from "../web/workspaces/requests.ts";
import { agentsToShow, agentText, canTurnOff, canTurnOn, deletionText, problemText } from "../web/workspaces/text.ts";

const now = 100_000_000;
const minute = 60_000;
const agent: AgentView = {
  address: "t1", createdAtMilliseconds: now - 60 * minute, machine: null, isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "done", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: now - 3 * minute, noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 0, location: null, repository: null, branch: null,
};
const state: ApplicationState = { terminals: "connected", coder: { kind: "ready" }, agents: [], workspaces: [], team: null, board: null, rooms: null, notes: null, usage: null, inbox: null, awake: null, browsers: null };
const rowOf = (changes: Partial<AgentView>) => rowsOf([{ ...agent, ...changes }], new Map(), now)[0] ?? assert.fail();
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the token comes from the address once, stays in the tab and leaves the address", () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const cleaned: string[] = [];
  const take = (hash: string) => takeToken({ hash, pathname: "/" }, storage, (path) => void cleaned.push(path));
  assert.equal(take(""), null);
  assert.equal(take("#token=first_-1"), "first_-1");
  assert.equal(take(""), "first_-1");
  assert.equal(take("#token=second"), "second");
  assert.equal(take("#other"), "second");
  assert.deepEqual(cleaned, ["/", "/"]);
});

function server(status: () => Promise<number>) {
  const opened: Parameters<ServerOptions["open"]>[0][] = [];
  const timers: { readonly delay: number; readonly run: () => void }[] = [];
  const connections: Connection[] = [];
  const states: ApplicationState[] = [];
  followServer({ open: (listeners) => void opened.push(listeners), sessionStatus: status, after: (delay, run) => void timers.push({ delay, run }), onState: (next) => void states.push(next), onConnection: (next) => void connections.push(next) });
  const lose = async () => {
    opened.at(-1)?.onClose();
    await settle();
  };
  return { opened, timers, connections, states, lose };
}

test("a lost server is tried again after 1, 2, 5 and then 10 s, and from 1 s after it answers", async () => {
  const { opened, timers, connections, states, lose } = server(() => Promise.reject(new Error("example")));
  opened[0]?.onText(JSON.stringify(state));
  assert.deepEqual([states, connections], [[state], ["connected"]]);
  for (const delay of [1000, 2000, 5000, 10_000, 10_000]) {
    await lose();
    assert.deepEqual([connections.at(-1), timers.at(-1)?.delay], ["reconnecting", delay]);
    timers.at(-1)?.run();
  }
  opened.at(-1)?.onText(JSON.stringify(state));
  await lose();
  assert.deepEqual([opened.length, timers.at(-1)?.delay], [6, 1000]);
});

test("an old token stops the page, and another answer doesn't", async () => {
  const refused = server(async () => 401);
  await refused.lose();
  assert.deepEqual([refused.connections.at(-1), refused.timers.length], ["refused", 0]);
  const accepted = server(async () => 204);
  await accepted.lose();
  assert.deepEqual([accepted.connections.at(-1), accepted.timers.length], ["reconnecting", 1]);
});

test("each problem has its notice, and a server that is gone hides the older ones", () => {
  const failing: ApplicationState = { ...state, terminals: "reconnecting", coder: { kind: "unavailable", instruction: "Run: coder login" } };
  assert.deepEqual(noticesOf("connected", state), []);
  assert.deepEqual(noticesOf("connecting", null), []);
  assert.match(noticesOf("connected", failing).join("\n"), /^hc isn't.*\nRun: coder login$/);
  assert.match(noticesOf("reconnecting", failing).join("\n"), /^The server.*The page shows the last known state\.$/);
  assert.match(noticesOf("reconnecting", null).join("\n"), /^The server.*Reconnecting\.$/);
  assert.deepEqual(noticesOf("refused", null), ["This address isn't valid. Open the one that the server showed when it started."]);
  assert.match(noticesOf("refused", failing).join("\n"), /^The server restarted.*in its terminal\. The page shows the last known state\.$/);
  assert.match(noticesOf("refused", failing, true).join("\n"), /in its terminal\. What you were writing comes back there\. The page/);
});

test("the notice of the browser is only for a hidden page that worked before, when the user allowed it", () => {
  const all = { isHidden: true, hadState: true, isAllowed: true };
  assert.deepEqual([all, { ...all, isHidden: false }, { ...all, hadState: false }, { ...all, isAllowed: false }].map(isToldOutside), [true, false, false, false]);
});

test("the agents that need attention come first, and then the newest", () => {
  const rows = rowsOf([
    { ...agent, address: "t1", status: "working" },
    { ...agent, address: "t2" },
    { ...agent, address: "t3", createdAtMilliseconds: now - minute },
    { ...agent, address: "t4", status: "blocked" },
    { ...agent, address: "t5", turnSeenInHerdr: 1 },
  ], new Map(), now);
  assert.deepEqual(rows.map(({ key }) => key.split(" ")[0]), ["t4", "t3", "t2", "t1", "t5"]);
  assert.equal(attentionText(rows), "3 need attention");
  assert.equal(attentionText(rows.slice(0, 1)), "1 needs attention");
  assert.equal(attentionText(rows.slice(3)), null);
});

test("a row says what the agent is, where it is and since when", () => {
  const row = rowOf({ machine: "coder.example", location: "example / 1", repository: "example", branch: "fix", isReachable: false });
  assert.deepEqual([row.details, row.text, row.elapsed, row.isRemote, row.isReachable], [["droid", "coder.example", "example / 1", "example", "fix"], "Finished, review", "3 min", true, false]);
  assert.equal(rowOf({}).isRemote, false);
  const silent = { hasReportedStatus: false, status: null, statusChangedAtMilliseconds: null };
  assert.deepEqual([rowOf(silent).text, rowOf(silent).elapsed], ["Didn't start, open the terminal", "1 h"]);
  assert.equal(rowOf({ status: null, statusChangedAtMilliseconds: null }).elapsed, null);
});

test("the message of an agent shows when it needs someone or failed", () => {
  const message = { statusMessage: "Example" };
  assert.deepEqual([rowOf({ ...message, status: "blocked", blockedKind: "permission" }).text, rowOf({ ...message, status: "blocked" }).text], ["Needs you: permission", "Needs you"]);
  assert.deepEqual((["blocked", "error", "working", "done"] as const).map((status) => rowOf({ ...message, status }).message), ["Example", "Example", null, null]);
});

test("the elapsed time uses the largest unit", () => {
  assert.deepEqual([-5, 59_999, minute, 60 * minute - 1, 60 * minute, 24 * 60 * minute - 1, 48 * 60 * minute].map(elapsedText), ["under 1 min", "under 1 min", "1 min", "59 min", "1 h", "23 h", "2 d"]);
});

test("a workspace with its clock ahead delays Finished by 5 s and no longer", () => {
  const agents = [{ ...agent, statusChangedAtMilliseconds: now + 10 * minute }];
  const first = receivedTimes(new Map(), agents, now);
  const later = receivedTimes(first, agents, now + 5000);
  assert.equal(rowsOf(agents, first, now + 4999)[0]?.text, "Working");
  assert.equal(rowsOf(agents, later, now + 5000)[0]?.text, "Finished, review");
  assert.equal(receivedTimes(later, [], now).size, 0);
});

test("a finished turn counts as seen only after its terminal was visible at rest", () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const key = keyOf(agent);
  const situation = () => rowsOf([agent], new Map(), now, storedTurns([agent], storage))[0]?.situation;
  saveSeenTurns([agent], new Set(), storage);
  saveSeenTurns([{ ...agent, status: "working" }], new Set([key]), storage);
  assert.equal(situation(), "finished");
  saveSeenTurns([agent], new Set([key]), storage);
  assert.equal(situation(), "stopped");
  saveSeenTurns([{ ...agent, turn: 0 }], new Set([key]), storage);
  assert.equal(situation(), "stopped");
  assert.equal(rowsOf([{ ...agent, createdAtMilliseconds: 1 }], new Map(), now, storedTurns([agent], storage))[0]?.situation, "finished");
});

const workspace: WorkspaceView = { name: "example", machine: "coder.example", template: "base", state: "running", acceptsTasks: true, deletionAtMilliseconds: null, problem: null, mayBeWorking: [] };

const buttonsIn = (situation: WorkspaceView["state"]) => [canTurnOn({ ...workspace, state: situation }), canTurnOff({ ...workspace, state: situation })];

test("each state of a workspace has its buttons", () => {
  assert.deepEqual([buttonsIn("stopped"), buttonsIn("running"), buttonsIn("failed")], [[true, false], [false, true], [true, true]]);
  (["starting", "stopping", "deleting", "unknown"] as const).forEach((situation) => assert.deepEqual(buttonsIn(situation), [false, false]));
});

test("the question shows the agents that the server names, with what each one does", () => {
  const { address, createdAtMilliseconds } = agent;
  const agents = [agent, { ...agent, address: "t2" }, { ...agent, createdAtMilliseconds: 1 }];
  assert.deepEqual(agentsToShow({ ...workspace, mayBeWorking: [{ address, createdAtMilliseconds }] }, agents), [agent]);
  assert.deepEqual((["working", "blocked", "unknown", null] as const).map((status) => agentText({ ...agent, status })), ["Working", "Needs you", "May be working", "May be working"]);
});

test("a workspace says what failed, how to see why, and when Coder deletes it", () => {
  assert.equal(problemText(workspace), null);
  assert.match(problemText({ ...workspace, problem: { action: "turnOn", reason: "failed" } }) ?? "", /^Turning on: .*failed.*coder start example$/);
  assert.match(problemText({ ...workspace, problem: { action: "turnOff", reason: "unconfirmed" } }) ?? "", /^Turning off: .*may still happen.*coder stop example$/);
  assert.equal(deletionText(workspace, now), null);
  assert.match(deletionText({ ...workspace, deletionAtMilliseconds: Date.UTC(2030, 5, 15, 12) }, now) ?? "", /^Coder deletes it on Jun 15, 2030/);
  assert.match(deletionText({ ...workspace, deletionAtMilliseconds: now }, now) ?? "", /any moment/);
});

test("the page sends the name and the agents, and says why the server refused", async () => {
  const sent: unknown[] = [];
  const answers = (answer: () => Promise<Response>) => (path: string, body?: unknown) => (sent.push([path, body]), answer());
  const accepts = answers(async () => new Response(null, { status: 202 }));
  const seen = [{ address: "t1", createdAtMilliseconds: 1 }];
  assert.deepEqual([await turnOn(accepts, "a/b"), await turnOff(accepts, "example", seen)], [null, null]);
  assert.deepEqual(sent, [["/api/workspaces/a%2Fb/start", {}], ["/api/workspaces/example/stop", { agentsSeen: seen }]]);
  const error = { code: "new_agents", message: "Example" };
  assert.deepEqual(await turnOn(answers(async () => Response.json({ error }, { status: 409 })), "example"), error);
  assert.equal((await turnOn(answers(() => Promise.reject(new Error("example"))), "example"))?.code, "no_answer");
});
