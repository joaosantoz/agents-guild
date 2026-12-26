import assert from "node:assert/strict";
import test from "node:test";
import type { RoomMessageView } from "../contract/rooms.ts";
import type { BackgroundView, BotView } from "../contract/team.ts";
import { leftWorkOf } from "../web/rooms/left-work.ts";
import { oldestOf } from "../web/team/background.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = 100_000_000;
const work = (key: string, minutes: number, name: string | null = key) => ({ key, name, kind: "command" as const, startedAtMilliseconds: now - minutes * 60_000 });
const known = (...keys: readonly string[]): BackgroundView => ({ kind: "known", total: keys.length, works: [], keys });
const bot = (background: BackgroundView, changes: Partial<BotView> = {}): BotView => ({ id: 1, project: 1, name: "maple", agent: "claude", folder: "/work/maple", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state: { kind: "ready" }, address: "t1", background, model: noModel, ...nothingSaid, oldTerminal: null, ...changes });
const answer = (...leftWork: RoomMessageView["leftWork"]) => ({ author: { kind: "bot", bot: 1, name: "maple" } as const, leftWork, isLastContinuation: false });
const keysOf = (background: BackgroundView, changes: Partial<BotView> = {}, areAgentsLive = true) => leftWorkOf(answer(work("build", 9), work("tests", 2)), [bot(background, changes)], areAgentsLive)?.running.map(({ key }) => key);

test("an answer shows only its own work that the bot still has, also beyond the ones that the list names", () => {
  assert.deepEqual(keysOf(known("older", "build", "tests")), ["build", "tests"]);
  assert.deepEqual(keysOf(known("older", "tests")), ["tests"]);
});

test("each answer follows the work of the bot that wrote it", () => {
  const bots = [bot(known("build"), { id: 2, name: "pebble" }), bot(known("tests"))];
  const by = (id: number) => leftWorkOf({ author: { kind: "bot", bot: id, name: "" }, leftWork: [work("build", 9), work("tests", 2)], isLastContinuation: false }, bots, true);
  assert.deepEqual([by(1), by(2)].map((left) => [left?.bot, left?.name, left?.running.map(({ key }) => key)]), [[1, "maple", ["tests"]], [2, "pebble", ["build"]]]);
});

test("an answer keeps its line, without work that runs, when the work left the list or it isn't known", () => {
  assert.deepEqual([keysOf(known("older")), keysOf({ kind: "notKnown" }), keysOf(known("build"), { state: { kind: "off", reason: null } }), keysOf(known("build"), {}, false)], [[], [], [], []]);
});

test("there is no line without work, for the user, and for a removed bot", () => {
  const bots = [bot(known("build"))];
  assert.deepEqual([leftWorkOf(answer(), bots, true), leftWorkOf({ author: { kind: "user", name: null }, leftWork: [work("build", 1)], isLastContinuation: false }, bots, true), leftWorkOf(answer(work("build", 1)), [], true)], [null, null, null]);
});

test("the last later text has a line also without work, but not for a removed bot", () => {
  const last = (...leftWork: RoomMessageView["leftWork"]) => ({ ...answer(...leftWork), isLastContinuation: true });
  const lineOf = (message: ReturnType<typeof last>, bots: readonly BotView[]) => leftWorkOf(message, bots, true);
  const bots = [bot(known("build"))];
  assert.deepEqual([lineOf(last(), bots), lineOf(last(), [])], [{ bot: 1, name: "maple", running: [], isLastText: true }, null]);
  assert.deepEqual([lineOf(last(work("build", 1)), bots)?.running.length, leftWorkOf(answer(work("build", 1)), bots, true)?.isLastText], [1, false]);
});

test("the line names the oldest work of the answer and counts the others, and a work without a name is its kind", () => {
  assert.deepEqual(oldestOf([work("build", 180), work("tests", 2)], 2, now), { name: "build", since: "· 3 h, and 1 more" });
  assert.deepEqual(oldestOf([work("build", 2, null)], 1, now), { name: "Command", since: "· 2 min" });
  assert.equal(oldestOf([], 0, now), null);
});
