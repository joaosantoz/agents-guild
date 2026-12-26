import assert from "node:assert/strict";
import test from "node:test";
import type { ApplicationState } from "../contract/state.ts";
import type { BackgroundView, BackgroundWorkView, BotState, BotView } from "../contract/team.ts";
import { knowsAgents } from "../web/notices.ts";
import { askedWork, oldestWork, shownWork } from "../web/team/background.ts";
import { noLook, noModel, nothingSaid } from "./models.ts";

const now = 100_000_000;
const minute = 60_000;
const work = (name: string | null, minutes: number, kind: BackgroundWorkView["kind"] = "command"): BackgroundWorkView => ({ kind, name, startedAtMilliseconds: now - minutes * minute });
const running = (total: number, ...works: readonly BackgroundWorkView[]): BackgroundView => ({ kind: "known", total, works, keys: [] });
const bot = (background: BackgroundView, state: BotState = { kind: "ready" }): BotView => ({ id: 1, project: 1, name: "ant", agent: "claude", folder: "/work/ant", description: "", descriptionVersion: 1, descriptionChange: null, lookChange: null, lead: { version: 1, bot: null, removed: null }, leadChange: null, look: noLook, state, address: "t1", background, model: noModel, ...nothingSaid, oldTerminal: null });
const many = (count: number) => Array.from({ length: count }, (_, index) => work(`work ${index + 1}`, 200 - index));
const off: BotState = { kind: "off", reason: null };

function text(one: BotView, areAgentsLive = true): string | null {
  const shown = shownWork(one, areAgentsLive, now);
  return shown.kind === "text" ? shown.text : null;
}

test("the list of bots shows the oldest work, for how long, and how many more", () => {
  assert.deepEqual(oldestWork(bot(running(1, work("Run the tests", 2))), now), { name: "Run the tests", since: "· 2 min" });
  assert.deepEqual(oldestWork(bot(running(7, ...many(7))), now), { name: "work 1", since: "· 3 h, and 6 more" });
  assert.deepEqual(oldestWork(bot(running(25, work(null, 0, "subagent"))), now), { name: "Subagent", since: "· under 1 min, and 24 more" });
});

test("the list of bots shows nothing when nothing runs or it isn't known", () => {
  assert.deepEqual([oldestWork(bot(running(0)), now), oldestWork(bot({ kind: "notKnown" }), now)], [null, null]);
});

test("the conversation says the kind of a work once", () => {
  assert.deepEqual(shownWork(bot(running(2, work("Build", 31), work(null, 12))), true, now), { kind: "list", first: [{ name: "Build", since: "Command · 31 min" }, { name: "Command", since: "12 min" }], rest: [], more: 0, unlisted: 0 });
});

test("the conversation shows five works, closes the others, and counts the ones that the server doesn't list", () => {
  const shown = shownWork(bot(running(23, ...many(20))), true, now);
  assert.ok(shown.kind === "list");
  assert.deepEqual([shown.first.length, shown.first[0]?.name, shown.rest.length, shown.rest[0]?.name, shown.more, shown.unlisted], [5, "work 1", 15, "work 6", 18, 3]);
});

test("the conversation never says that nothing runs when it isn't known", () => {
  assert.equal(text(bot(running(0))), "No work in the background in this session.");
  assert.equal(text(bot({ kind: "notKnown" })), "It isn't known if this bot has work in the background.");
  assert.equal(text(bot({ kind: "notKnown" }, off)), "The bot is off, so it isn't known if work that it left goes on.");
  assert.equal(text(bot(running(0), off)), "The bot is off, so it isn't known if work that it left goes on.");
});

const state = (terminals: ApplicationState["terminals"]): ApplicationState => ({ terminals, coder: { kind: "ready" }, agents: [], workspaces: [], team: null, board: null, rooms: null, notes: null, usage: null, inbox: null, awake: null, browsers: null });

test("without the server or without hc, the conversation says that the work isn't known, as the question does", () => {
  const notKnown = "It isn't known if this bot has work in the background.";
  const [server, hc, both] = [knowsAgents("reconnecting", state("connected")), knowsAgents("connected", state("reconnecting")), knowsAgents("connected", state("connected"))];
  const busy = bot(running(1, work("Build", 1)));
  assert.deepEqual([server, hc].flatMap((live) => [text(bot(running(0)), live), text(busy, live)]), [notKnown, notKnown, notKnown, notKnown]);
  assert.deepEqual([server, hc].map((live) => askedWork(busy, live, now)), [{ kind: "notKnown" }, { kind: "notKnown" }]);
  assert.equal(text(bot(running(0)), both), "No work in the background in this session.");
  assert.equal(text(bot(running(0), off), false), "The bot is off, so it isn't known if work that it left goes on.");
});

test("the question before turning off lists at most five works", () => {
  const asked = askedWork(bot(running(7, ...many(7))), true, now);
  assert.ok(asked?.kind === "list");
  assert.deepEqual([asked.first.length, asked.more], [5, 2]);
});

test("the question says that the work isn't known without the connection, and adds nothing when nothing runs or the bot is off", () => {
  const busy = running(1, work("Build", 1));
  assert.deepEqual([askedWork(bot(busy), false, now), askedWork(bot({ kind: "notKnown" }), true, now)], [{ kind: "notKnown" }, { kind: "notKnown" }]);
  assert.deepEqual([askedWork(bot(running(0)), true, now), askedWork(bot({ kind: "notKnown" }, off), true, now)], [null, null]);
});
