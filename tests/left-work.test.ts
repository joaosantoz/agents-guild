import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Entry } from "../server/core/ports/conversations.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { graceAfterStart } from "../server/core/team/room-loop.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { claude, claudeLine, filesOf, header, type Line, text, time } from "./conversation-kinds.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";

const said = (line: Line, second: number): Line => ({ ...line, timestamp: time(second) });
const calls = (id: string, input: object) => claudeLine("assistant", { content: [{ type: "tool_use", id, name: "Bash", input }], stop_reason: "tool_use" });
const answered = (id: string, result: object, second: number) => said(claudeLine("user", { content: [{ type: "tool_result", tool_use_id: id, content: "x" }] }, { toolUseResult: result }), second);
const command = (key: string, second = 2, input: object = { command: "SECRET", description: `work ${key}` }): readonly Line[] => [calls(`call-${key}`, input), answered(`call-${key}`, { backgroundTaskId: key }, second)];
const agent = (key: string, second = 2): readonly Line[] => [calls(`call-${key}`, { prompt: "SECRET", description: "from the call" }), answered(`call-${key}`, { status: "async_launched", agentId: key, description: `agent ${key}`, prompt: "SECRET" }, second)];
const notice = (key: string, status = "completed"): Line => ({ type: "queue-operation", operation: "enqueue", timestamp: time(9), content: `<task-notification>\n<task-id>${key}</task-id>\n<status>${status}</status>\n<summary>x</summary>\n</task-notification>` });
const began = claudeLine("user", { content: "<task-notification>" }, { origin: { kind: "task-notification" } });
const ends = claudeLine("assistant", { content: text("answer"), stop_reason: "end_turn" });
const mine = claude.received(header("one"));

async function leftBy(context: TestContext, lines: readonly Line[], mark = "one") {
  const { folder, conversations, write } = filesOf(context, claude);
  write("one", lines);
  const { entries } = await conversations.read(folder, "one", null);
  const turn = turnOf(entries, mark, true);
  assert.ok(turn.kind === "finished", turn.kind);
  assert.doesNotMatch(JSON.stringify(entries.filter(({ kind }) => kind === "work")), /SECRET/);
  return (turn.works ?? []).map(({ key, kind, name, startedAtMilliseconds }) => [key, kind, name, new Date(startedAtMilliseconds).getUTCSeconds()]);
}

test("an answer has the works that began in its turn and still ran at its end, the oldest first", async (context) => {
  const cases: Readonly<Record<string, readonly [readonly Line[], readonly unknown[]]>> = {
    "a command and a subagent": [[mine, ...command("b", 4), ...agent("a", 3), ends], [["a", "subagent", "agent a", 3], ["b", "command", "work b", 4]]],
    "nothing": [[mine, calls("c", { description: "x" }), answered("c", { stdout: "x" }, 2), ends], []],
    "a work of an earlier turn": [[claude.received(header("zero")), ...command("old"), ends, mine, ends], []],
    "a work that ended in the turn": [[mine, ...command("a"), notice("a"), ...command("b"), ends], [["b", "command", "work b", 2]]],
    "a work that ended after the turn": [[mine, ...command("a"), ends, notice("a"), began, ends], [["a", "command", "work a", 2]]],
    "a work that the bot stopped": [[mine, ...command("a"), answered("s", { message: "x", task_id: "a", task_type: "local_bash" }, 3), ends], []],
    "a work of the turn that a notice began": [[mine, ...command("a"), ends, notice("a"), began, ...command("b"), ends], [["a", "command", "work a", 2]]],
    "a notice of an old work in the middle": [[claude.received(header("zero")), ...command("old"), ends, mine, notice("old"), ...command("a"), ends], [["a", "command", "work a", 2]]],
    "a command without a description": [[mine, ...command("a", 2, { command: "SECRET" }), ends], [["a", "command", null, 2]]],
    "a subagent that began again": [[mine, calls("s", { description: "a message" }), answered("s", { success: true, resumedAgentId: "a" }, 2), ends], [["a", "subagent", null, 2]]],
    "a status that isn't known": [[mine, ...command("a"), notice("a", "other"), ends], []],
    "a format that isn't known": [[mine, ...command("a"), answered("z", { backgroundTaskId: 7 }, 3), ends], []],
  };
  for (const [name, [lines, expected]] of Object.entries(cases)) assert.deepEqual(await leftBy(context, lines), expected, name);
});

test("a work that began or stopped in a line over 64 KB is the same as in a short one", async (context) => {
  const long = "x".repeat(70_000);
  const cases: Readonly<Record<string, readonly [Line, readonly unknown[]]>> = {
    "a subagent": [answered("s", { status: "async_launched", agentId: "b", description: "agent b", prompt: long }, 3), [["a", "command", "work a", 2], ["b", "subagent", "agent b", 3]]],
    "a subagent that began again": [answered("s", { resumedAgentId: "b", message: long }, 3), [["a", "command", "work a", 2], ["b", "subagent", null, 3]]],
    "a command": [answered("s", { backgroundTaskId: "b", stdout: long }, 3), [["a", "command", "work a", 2], ["b", "command", null, 3]]],
    "a stop": [answered("s", { message: long, task_id: "a", task_type: "local_bash" }, 3), []],
  };
  for (const [name, [line, expected]] of Object.entries(cases)) assert.deepEqual(await leftBy(context, [mine, ...command("a"), line, ends]), expected, name);
});

test("a long output of another tool isn't parsed, also when its text names the fields of a work", async (context) => {
  const { folder, conversations, write } = filesOf(context, claude);
  const names = JSON.stringify({ backgroundTaskId: "a", status: "async_launched", resumedAgentId: "a", task_type: "x", answers: { a: "b" } });
  write("one", [answered("s", { stdout: `${names}${"x".repeat(70_000)}` }, 3), mine]);
  const { mock } = context.mock.method(JSON, "parse");
  await conversations.read(folder, "one", null);
  const count = mock.callCount();
  mock.restore();
  assert.equal(count, 1);
});

test("a message that entered the turn that a notice began has only the works that began in that turn, after it", async (context) => {
  const lines = [claude.received(header("zero")), ...command("old"), ends, notice("old"), began, ...command("before"), mine, ...command("a"), ends];
  assert.deepEqual(await leftBy(context, lines), [["a", "command", "work a", 2]]);
});

test("the name of a work has at most 200 characters, in one line", async (context) => {
  const [[, , name] = []] = await leftBy(context, [mine, ...command("a", 2, { description: `one\n${"x".repeat(500)}` }), ends]);
  assert.equal(String(name).length, 200);
  assert.match(String(name), /^one x/);
});

test("the works aren't in the pages of the conversation", async (context) => {
  const { folder, conversations, write } = filesOf(context, claude);
  write("one", [mine, ...command("a"), ends]);
  const { entries } = await conversations.readPage(folder, "one", null, "back");
  assert.deepEqual(entries.map(({ kind }) => kind), ["received", "step", "reply", "ended"]);
});

const base = { id: "id", atMilliseconds: 1 };
const work = (key: string, startedAtMilliseconds = 2): Entry => ({ ...base, kind: "work", change: { kind: "answered", calls: [], work: { key, kind: "command", name: `work ${key}`, startedAtMilliseconds }, nameOfCall: true, stopped: [] } });

async function room(context: TestContext) {
  const world = await deliveringWorld(context);
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  await world.askRooms();
  world.clock.now += graceAfterStart;
  const answers = async (bot: number, answer: string, ...entries: readonly Entry[]) => {
    world.receives(bot);
    await world.look(bot);
    entries.forEach((entry) => world.tell(bot, entry));
    world.tell(bot, { kind: "reply", text: answer }, complete);
    world.status(bot, "idle");
    await world.look(bot);
    await world.advance(3000);
  };
  const asks = async (written: string) => {
    writeInRoom(world.team().rooms, 1, written, world.clock.now);
    world.loop().lookAtNew();
    await world.askRooms();
  };
  const left = (team = world.team()) => (team.roomsPage.lines(1, { kind: "newest" }, 50) ?? assert.fail()).filter(({ author }) => author.kind === "bot").map(({ text: answer, leftWork }) => [answer, leftWork.map(({ key }) => key)]);
  return { ...world, asks, answers, left };
}

test("the works are saved with the answer in the room, and stay after a restart and in a restored copy", async (context) => {
  const world = await room(context);
  await world.asks("@ant @bay @cod");
  await world.answers(1, "Started", work("b", 5), work("a", 3));
  await world.answers(2, "PASS", work("c"));
  await world.answers(3, "Done");
  const expected = [["Done", []], ["Started", ["a", "b"]]];
  assert.deepEqual(world.left().toSorted(), expected);
  const [line] = (world.team().roomsPage.lines(1, { kind: "newest" }, 50) ?? []).filter(({ text: answer }) => answer === "Started");
  assert.deepEqual(line?.leftWork[0], { key: "a", kind: "command", name: "work a", startedAtMilliseconds: 3 });
  assert.deepEqual(world.rows("select count(*) from left_work").flat(), [2]);
  await world.stop();
  await world.start();
  assert.deepEqual(world.left().toSorted(), expected);
  await world.team().store.copyDaily("2026-01-01");
  const copies = join(world.path, "..", "copies");
  const folder = join(world.path, "..", "..", "restored");
  mkdirSync(folder, { mode: 0o700 });
  copyFileSync(join(copies, readdirSync(copies)[0] ?? assert.fail()), join(folder, "team.db"));
  const restored = await openTeam({ rules: deliveryRules, folder, now: () => 9 });
  context.after(restored.close);
  assert.deepEqual(world.left(restored).toSorted(), expected);
  assert.deepEqual(restored.background.openSessions(), []);
});

test("the works of a direct answer aren't in the room, and the works of one answer aren't in the next", async (context) => {
  const world = await room(context);
  world.fromUser("go", 1);
  await world.look(1);
  await world.answers(1, "Direct", work("a"));
  await world.asks("@ant");
  await world.answers(1, "First", work("b"));
  await world.asks("@ant");
  await world.answers(1, "Second");
  assert.deepEqual(world.left().toSorted(), [["First", ["b"]], ["Second", []]]);
  assert.deepEqual(world.rows("select key from left_work order by key").flat(), ["a", "b"]);
});
