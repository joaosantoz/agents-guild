import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaudeBackground } from "../server/adapters/claude/background.ts";
import { newsIn, turnAfter } from "../server/adapters/claude/steps.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { TurnRead } from "../server/core/ports/background.ts";
import { inLines, inOneLine } from "../server/core/ports/one-line.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { followBackground } from "../server/core/team/background.ts";
import { turnOfBot } from "../server/core/team/bot-turn.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { labelsOf, workingSessions } from "../server/core/team/rules.ts";
import { createSaid } from "../server/core/team/said.ts";
import { goOnText } from "../server/core/team/text.ts";
import { claudeLine, type Line, text, time } from "./conversation-kinds.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const at = (second: number) => Date.parse(time(second));
const password = "hunter2-SECRET";
const typed = (words: string, second = 5) => claudeLine("user", { content: words }, { timestamp: time(second), origin: { kind: "human" } });
const thought = (stop: string | null = null) => claudeLine("assistant", { content: [{ type: "thinking", thinking: password }], stop_reason: stop });
const calls = (...uses: readonly (readonly [id: string, name: string, input?: object])[]) => claudeLine("assistant", { content: uses.map(([id, name, input = {}]) => ({ type: "tool_use", id, name, input })), stop_reason: "tool_use" });
const started = (id: string, name: string, input: object = {}): Line => ({ type: "call-started", toolUseId: id, name, input, timestamp: time(5) });
const result = (id: string) => claudeLine("user", { content: [{ type: "tool_result", tool_use_id: id, content: password }] });
const reply = (words: string, second = 6, stop = "end_turn") => claudeLine("assistant", { content: text(words), stop_reason: stop }, { uuid: `reply-${second}`, timestamp: time(second) });
const interrupted = claudeLine("user", { content: text("[Request interrupted by user]") }, { interruptedMessageId: "m" });

const after = (...lines: readonly Line[]) => lines.reduce<TurnRead | null>(turnAfter, null);
const doingAfter = (...lines: readonly Line[]) => {
  const turn = after(...lines);
  return turn?.kind === "running" ? (turn.calls.at(-1)?.doing ?? "thinking") : (turn?.kind ?? "not known");
};

test("each tool of Claude Code has its kind, and another one is only a tool", () => {
  const kinds = { Bash: "command", Read: "reading", Edit: "editing", Write: "editing", NotebookEdit: "editing", Grep: "searching", Glob: "searching", WebFetch: "web", WebSearch: "web", Agent: "tool", Skill: "tool", mcp__mail__send: "tool", constructor: "tool" };
  for (const [name, kind] of Object.entries(kinds)) {
    assert.equal(doingAfter(typed("go"), started("a", name)), kind, name);
    assert.equal(doingAfter(typed("go"), calls(["a", name])), kind, name);
  }
});

const doing = (command: string) => doingAfter(typed("go"), started("a", "Bash", { command }));

test("only the command of the team that writes is a message to a bot, also with its old name", () => {
  for (const name of ["guild", "team"]) {
    for (const command of [`/team/bin/${name} message maple hello`, `'/my team/bin/${name}' message maple < note`, `cd /work && "/my team/bin/${name}" room write plans hi`]) assert.equal(doing(command), "message", command);
    for (const command of [`/team/bin/${name} message list`, `/team/bin/${name} message cancel 3`, `/team/bin/${name} board list`, `/team/bin/${name} room list`, "echo message maple", `cat /team/bin/${name}s message`]) assert.equal(doing(command), "command", command);
  }
});

test("a turn thinks between its tools, and ends with its answer or an interruption", () => {
  const begun = [typed("go"), thought()];
  assert.equal(doingAfter(), "not known");
  assert.equal(doingAfter(typed("go")), "thinking");
  assert.equal(doingAfter(...begun, started("a", "Read")), "reading");
  assert.equal(doingAfter(...begun, started("a", "Read"), calls(["a", "Read"]), result("a")), "thinking");
  assert.equal(doingAfter(...begun, started("a", "Read"), result("a"), reply("done")), "ended");
  assert.equal(doingAfter(...begun, started("a", "Read"), interrupted), "ended");
  assert.equal(doingAfter(...begun, reply("done"), typed("again")), "thinking");
});

test("a thought that already has the end of the turn doesn't end it, nor the tool that began before it", () => {
  assert.equal(doingAfter(typed("go"), thought("end_turn")), "thinking");
  assert.equal(doingAfter(typed("go"), started("a", "Bash"), thought("tool_use")), "command");
});

test("with several tools the last one that still runs appears", () => {
  const both = [typed("go"), started("a", "Read"), calls(["a", "Read"], ["b", "WebFetch"])];
  assert.equal(doingAfter(...both), "web");
  assert.equal(doingAfter(...both, result("b")), "reading");
  assert.equal(doingAfter(...both, result("a"), result("b")), "thinking");
});

test("the lines of a subagent and a command typed in the terminal change nothing", () => {
  const sub = { ...started("s", "Bash"), isSidechain: true };
  assert.equal(doingAfter(typed("go"), started("a", "Read"), sub), "reading");
  assert.equal(doingAfter(typed("go"), reply("done"), typed("<command-name>/model</command-name>"), typed("<bash-input>ls</bash-input>")), "ended");
});

const terminal = (state: string | null) => ({ status: state && { state } }) as unknown as Terminal;

test("a turn appears only while hc says that the agent works", () => {
  const step = { kind: "step", doing: "web" } as const;
  assert.deepEqual(turnOfBot(true, terminal("working"), step), { kind: "running", doing: "web" });
  assert.deepEqual(turnOfBot(true, terminal("working"), { kind: "notKnown" }), { kind: "running", doing: null });
  assert.deepEqual(turnOfBot(true, terminal("working"), { kind: "onlyBackground" }), { kind: "none" });
  for (const state of ["idle", "done", "blocked", "error"]) assert.deepEqual(turnOfBot(true, terminal(state), step), { kind: "none" }, state);
  assert.deepEqual(turnOfBot(false, null, step), { kind: "none" });
  for (const unknown of [null, terminal(null), terminal("unknown")]) assert.deepEqual(turnOfBot(true, unknown, step), { kind: "notKnown" });
});

const labelled = (state: string, team: string, session: number) => ({ status: { state }, labels: labelsOf(team, session) }) as unknown as Terminal;

test("only the terminals of this team that work are looked at each second", () => {
  assert.deepEqual([...workingSessions([labelled("working", "mine", 1), labelled("idle", "mine", 2), labelled("working", "other", 3)], "mine")], [1]);
});

test("the last message is one line without control or direction characters, cut at 200 by whole characters", () => {
  assert.equal(inOneLine("  two\r\n\tlines\u001b[31m \u202egpj\u2066 end "), "two lines [31m gpj end");
  assert.equal(inOneLine("a".repeat(300)), "a".repeat(200));
  const family = "👨‍👩‍👧";
  const cut = inOneLine(`${"a".repeat(197)}${family}`);
  assert.equal(cut, "a".repeat(197));
  assert.equal([...inOneLine(family.repeat(100))].length, 200);
  assert.equal(inOneLine(`${"a".repeat(10)}\ud800`), `${"a".repeat(10)}\ufffd`);
  assert.equal(inOneLine(" \n\u202e "), "");
});

test("the text for the page keeps one break for several, with the same limit and without the same characters", () => {
  assert.equal(inLines("\n ## Done\r\n\r\n \n- a\t b\u001b[31m\u202e\n"), "## Done\n- a b [31m");
  assert.equal(inLines("a\n".repeat(300)), "a\n".repeat(100).trimEnd());
});

test("the news of the lines are the last text of the bot, what came after it, and an answer that ended well", () => {
  const news = newsIn([typed("first", 1), reply("half", 2, "tool_use"), typed("second", 3), reply("whole", 4), typed("third", 5), typed("<command-name>/clear</command-name>", 6)]);
  assert.deepEqual(news, { written: [{ kind: "reply", atMilliseconds: at(4), text: "whole" }, { kind: "received", atMilliseconds: at(5), text: "third" }], answer: { entry: "reply-4/0", atMilliseconds: at(4) } });
  assert.equal(newsIn([reply("half", 2, "tool_use")]).answer, null);
  assert.equal(newsIn([interrupted]).answer, null);
  assert.equal(newsIn([reply("cut", 2, "max_tokens")]).answer, null);
});

async function world(context: TestContext) {
  const root = temporaryFolder(context);
  const folder = join(root, "maple");
  const place = join(root, ".claude", "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
  [folder, place, join(root, "pebble")].forEach((path) => mkdirSync(path, { recursive: true }));
  const clock = { now: Date.now() - 1000 };
  const open = () => openTeam({ rules: deliveryRules, folder: join(root, "team"), now: () => clock.now });
  const team = await open();
  let current = team;
  context.after(async () => current.close());
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  for (const [name, path] of [["maple", folder], ["pebble", join(root, "pebble")]] as const) assert.equal(team.store.createBot({ project: 1, name, agent: "claude", folder: path, description: "", reusesFolder: false }, clock.now).kind, "created");
  const errors: unknown[] = [];
  const working = new Set<number>();
  const timers = new Map<number, () => void>();
  const start = (opened = current) => {
    current = opened;
    let changes = 0;
    const said = createSaid({ store: opened.said, sentWith: opened.queue.sentWith, imagesOf: opened.queue.imagesOf });
    const follower = followBackground({
      store: opened.background, said, programs: new Map([["claude", { background: createClaudeBackground(root) }]]), working: () => new Set(working), now: () => clock.now,
      after: (milliseconds, run) => (timers.set(milliseconds, run), () => void timers.delete(milliseconds)), onChange: () => void (changes += 1), onError: (_bot, error) => void errors.push(error),
    });
    return { said, follower, changes: () => changes, look: () => follower.lookNow(1), step: () => follower.stepOf(1, opened.sessions.bot(1)?.session?.id ?? null) };
  };
  const begin = async ({ follower }: ReturnType<typeof start>, conversation: string) => {
    const follow = await follower.prepare(current.sessions.bot(1) ?? assert.fail(), conversation);
    const session = current.sessions.begin(1, conversation, clock.now);
    follow(session);
    return session;
  };
  const add = (conversation: string, ...lines: readonly Line[]) => appendFileSync(join(place, `${conversation}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const reopen = async () => {
    await current.close();
    current = await open();
    return start(current);
  };
  return { root, team, clock, errors, working, timers, start, begin, add, reopen, path: join(root, "team", "team.db") };
}

test("a password in a command, a path or a result never reaches the state, the database or an error", async (context) => {
  const { start, begin, add, team, errors, path } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", typed("go"), started("a", "Bash", { command: `echo ${password}` }), calls(["a", "Bash", { command: `echo ${password}` }], ["b", "Read", { file_path: `/${password}` }]));
  await live.look();
  assert.deepEqual(live.step(), { kind: "step", doing: "reading" });
  const seen = [JSON.stringify([live.step(), live.said.viewOf(1), live.follower.viewOf(1, 1)])];
  add("one", result("a"), result("b"), thought(), reply("done"));
  await live.look();
  seen.push(JSON.stringify([live.step(), live.said.viewOf(1), live.follower.viewOf(1, 1)]));
  assert.equal(live.said.viewOf(1).lastMessage?.text, "done");
  const saved = ["background", "said"].map((table) => JSON.stringify(rowsIn(path, `select * from ${table}`)));
  assert.ok(![...seen, ...saved, String(errors)].join().includes("SECRET"));
  assert.ok(team.id);
});

test("an answer seen in one tab is seen in all, also after a restart, and a late request brings nothing back", async (context) => {
  const { start, begin, add, reopen } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", typed("go"), reply("first", 6));
  await live.look();
  assert.deepEqual(live.said.viewOf(1).unseenAnswer, { entry: "reply-6/0", atMilliseconds: at(6) });
  live.said.see(1, at(6));
  assert.equal(live.said.viewOf(1).unseenAnswer, null);
  add("one", typed("more", 7), reply("second", 8));
  await live.look();
  live.said.see(1, at(6));
  assert.equal(live.said.viewOf(1).unseenAnswer?.entry, "reply-8/0");
  const again = await reopen();
  assert.deepEqual(again.said.viewOf(1), { lastMessage: { author: { kind: "self" }, atMilliseconds: at(8), text: "second" }, unseenAnswer: { entry: "reply-8/0", atMilliseconds: at(8) } });
  again.said.see(1, at(8));
  again.said.see(1, at(6));
  assert.equal(again.said.viewOf(1).unseenAnswer, null);
  assert.equal((await reopen()).said.viewOf(1).unseenAnswer, null);
});

test("the progress changes with each new line, stays in silence and after a restart, and isn't known without the file", async (context) => {
  const { start, begin, add, reopen, root } = await world(context);
  const live = start();
  await begin(live, "one");
  const progressAfter = async (one: ReturnType<typeof start>) => {
    await one.look();
    return one.follower.progressOf(1);
  };
  add("one", typed("go"), started("a", "Bash"));
  const first = await progressAfter(live);
  assert.ok(first !== null && !first.includes("go"));
  assert.equal(await progressAfter(live), first);
  add("one", result("a"));
  const second = await progressAfter(live);
  assert.notEqual(second, first);
  const again = await reopen();
  assert.equal(await progressAfter(again), second);
  rmSync(join(root, ".claude"), { recursive: true });
  assert.equal(await progressAfter(again), null);
});

test("a time from the future hides no answer that comes later", async (context) => {
  const { start, begin, add } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", reply("first", 6));
  await live.look();
  live.said.see(1, at(9999));
  add("one", reply("second", 8));
  await live.look();
  assert.equal(live.said.viewOf(1).unseenAnswer?.entry, "reply-8/0");
});

test("the last message has its author, and a text of the app or of a room doesn't take its place", async (context) => {
  const { team, start } = await world(context);
  const sent = new Map<string, unknown>([["b", { author: { kind: "bot", bot: 2, name: "pebble" }, room: null }], ["u", { author: { kind: "user" }, room: null }], ["a", { author: { kind: "app" }, room: null }], ["g", { author: { kind: "user" }, room: null, kind: "goOn" }], ["r", { author: { kind: "user" }, room: 3 }]]);
  const said = createSaid({ store: team.said, imagesOf: () => new Map(), sentWith: (_bot, marks) => marks.map((mark) => ({ mark, kind: "message", text: `text ${mark}`, parts: null, ...(sent.get(mark) as object) })) as never });
  const hear = (mark: string) => {
    const place = mark === "r" ? "room" : "from";
    said.heard(1, { written: [{ kind: "received", atMilliseconds: 1, text: `<guild id="${mark}" ${place}="x">\n${mark === "g" ? goOnText : `text ${mark}`}\n</guild>` }], answer: null, conversation: "one" });
    return said.viewOf(1).lastMessage;
  };
  assert.deepEqual(hear("b"), { author: { kind: "bot", bot: 2, name: "pebble" }, atMilliseconds: 1, text: "text b" });
  for (const mark of ["a", "g", "r"]) assert.equal(hear(mark)?.text, "text b", mark);
  assert.deepEqual(hear("u"), { author: { kind: "user" }, atMilliseconds: 1, text: "text u" });
  assert.equal(start().said.viewOf(2).lastMessage, null);
});

test("another conversation takes the answer not seen away, and keeps the last message", async (context) => {
  const { team } = await world(context);
  const said = createSaid({ store: team.said, imagesOf: () => new Map(), sentWith: () => [] });
  said.heard(1, { written: [{ kind: "reply", atMilliseconds: 5, text: "done" }], answer: { entry: "r", atMilliseconds: 5 }, conversation: "one" });
  said.heard(1, { written: [], answer: null, conversation: "two" });
  assert.deepEqual(said.viewOf(1), { lastMessage: { author: { kind: "self" }, atMilliseconds: 5, text: "done" }, unseenAnswer: null });
});

async function eventually(what: string, isTrue: () => boolean): Promise<void> {
  const limit = Date.now() + 10_000;
  while (!isTrue()) {
    assert.ok(Date.now() < limit, `waited too long for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("a conversation that can't be followed anymore leaves no old message and no mark, also after a restart", async (context) => {
  const { start, begin, add, team, reopen } = await world(context);
  const live = start();
  const session = await begin(live, "one");
  add("one", reply("old answer", 6));
  await live.look();
  assert.ok(live.said.viewOf(1).unseenAnswer);
  const told = live.changes();
  add("three", typed("in the terminal"));
  add("two", typed("from the page"));
  team.sessions.saveConversation(session, "two", Date.now() + 60_000);
  await live.look();
  assert.deepEqual([live.said.viewOf(1), live.step()], [{ lastMessage: null, unseenAnswer: null }, { kind: "notKnown" }]);
  assert.ok(live.changes() > told);
  add("two", reply("new answer", 8));
  await live.look();
  assert.deepEqual((await reopen()).said.viewOf(1), { lastMessage: null, unseenAnswer: null });
});

test("a bot that opens in another conversation loses the mark, and in the same one keeps it", async (context) => {
  const { start, begin, add, team, clock } = await world(context);
  const live = start();
  const open = async (conversation: string) => {
    team.sessions.end(team.sessions.bot(1)?.session?.id ?? 0, clock.now, null);
    await begin(live, conversation);
    await live.look();
    return live.said.viewOf(1);
  };
  await begin(live, "one");
  add("one", reply("answer", 6));
  await live.look();
  assert.equal((await open("one")).unseenAnswer?.entry, "reply-6/0");
  add("two", { type: "progress" });
  const { lastMessage, unseenAnswer } = await open("two");
  assert.deepEqual([lastMessage?.text, unseenAnswer], ["answer", null]);
});

test("after a restart, a bot that goes on in the same conversation keeps the mark", async (context) => {
  const { start, begin, add, reopen, clock } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", reply("answer", 6));
  // The position is saved too, so the new server doesn't read the answer again.
  clock.now += 60_000;
  await live.look();
  const again = await reopen();
  await again.look();
  add("one", typed("more", 7));
  await again.look();
  const { lastMessage, unseenAnswer } = again.said.viewOf(1);
  assert.deepEqual([lastMessage?.text, unseenAnswer?.entry], ["more", "reply-6/0"]);
});

test("a message that was lost stays lost after a restart, also when there was no answer", async (context) => {
  const { team } = await world(context);
  const open = () => createSaid({ store: team.said, imagesOf: () => new Map(), sentWith: () => [] });
  const said = open();
  said.heard(1, { written: [{ kind: "reply", atMilliseconds: 5, text: "half" }], answer: null, conversation: "one" });
  said.save(1);
  assert.equal(open().viewOf(1).lastMessage?.text, "half");
  assert.deepEqual([said.lost(1), said.lost(1)], [true, false]);
  assert.equal(open().viewOf(1).lastMessage, null);
});

test("after a /clear the step of the old conversation isn't the one of the new", async (context) => {
  const { start, begin, add, team } = await world(context);
  const live = start();
  const session = await begin(live, "one");
  add("one", typed("go"), started("a", "Bash"));
  await live.look();
  add("two", { type: "progress" });
  team.sessions.saveConversation(session, "two", Date.now() + 60_000);
  await live.look();
  assert.deepEqual(live.step(), { kind: "notKnown" });
});

test("the last message is saved before the position, so a failure between the two loses nothing", async (context) => {
  const { start, begin, add, team, clock, path } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", typed("remember this"));
  await live.look();
  clock.now += 30_000;
  context.mock.method(team.background, "save", () => assert.fail("disk I/O error"));
  add("one", { type: "progress" });
  await live.look();
  assert.deepEqual(rowsIn(path, "select text from said where bot = 1"), [["remember this"]]);
});

test("the database keeps the latest time that was seen", async (context) => {
  const { team } = await world(context);
  team.said.save(1, { message: null, answer: { entry: "a", atMilliseconds: 9, conversation: "one" } });
  team.said.see(1, 9);
  team.said.see(1, 5);
  assert.equal(team.said.all().get(1)?.seenAtMilliseconds, 9);
});

test("a turn is read each second while it runs and 3 seconds more, and nothing is told when no step changed", async (context) => {
  const { start, begin, add, clock, working, timers } = await world(context);
  const live = start();
  const session = await begin(live, "one");
  const second = async (isLast = false) => {
    const run = timers.get(1000) ?? assert.fail("nothing waits");
    timers.delete(1000);
    clock.now += 1000;
    run();
    if (!isLast) await eventually("the next look", () => timers.has(1000));
  };
  working.add(session);
  live.follower.terminalsChanged();
  await eventually("the first look", () => timers.has(1000));
  add("one", typed("go"), started("a", "Bash"));
  await second();
  assert.deepEqual(live.step(), { kind: "step", doing: "command" });
  const before = live.changes();
  add("one", started("b", "Read"));
  await second();
  assert.deepEqual([live.step(), live.changes()], [{ kind: "step", doing: "reading" }, before + 1]);
  add("one", result("b"), started("c", "Bash"));
  await second();
  const told = live.changes();
  await second();
  live.follower.terminalsChanged();
  assert.equal(live.changes(), told);
  working.clear();
  live.follower.terminalsChanged();
  add("one", result("a"), result("c"), reply("done"));
  await second();
  assert.equal(live.said.viewOf(1).lastMessage?.text, "done");
  await second();
  await second(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(timers.has(1000), false);
});

test("after a restart the step isn't known until the next line", async (context) => {
  const { start, begin, add, clock, reopen } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", typed("go"), started("a", "Bash"));
  await live.look();
  clock.now += 30_000;
  await live.look();
  const again = await reopen();
  await again.look();
  add("one", { type: "progress" });
  await again.look();
  assert.deepEqual(again.step(), { kind: "notKnown" });
  add("one", started("b", "Read"));
  await again.look();
  assert.deepEqual(again.step(), { kind: "step", doing: "reading" });
});

test("an old database opens with nothing not seen and no last message, and an answer from before stays seen", async (context) => {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const path = createOldTeam(folder, readMigrations().slice(0, 34));
  writeIn(path, "insert into project (name, card_prefix) values ('one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'maple', 'claude', '/a', 1)");
  const team = await openTeam({ rules: deliveryRules, folder, now: Date.now });
  context.after(team.close);
  const said = createSaid({ store: team.said, imagesOf: () => new Map(), sentWith: () => [] });
  assert.deepEqual(said.viewOf(1), { lastMessage: null, unseenAnswer: null });
  said.heard(1, { written: [], answer: { entry: "old", atMilliseconds: Date.now() - 60_000 }, conversation: "one" });
  assert.equal(said.viewOf(1).unseenAnswer, null);
  said.heard(1, { written: [], answer: { entry: "new", atMilliseconds: Date.now() + 60_000 }, conversation: "one" });
  assert.equal(said.viewOf(1).unseenAnswer?.entry, "new");
});

test("a restored copy forgets the last message and marks no old answer as not seen", async (context) => {
  const { start, begin, add, path, reopen } = await world(context);
  const live = start();
  await begin(live, "one");
  add("one", reply("done", 6));
  await live.look();
  assert.ok(live.said.viewOf(1).unseenAnswer);
  writeIn(path, "update team set is_copy = 1");
  assert.deepEqual((await reopen()).said.viewOf(1), { lastMessage: null, unseenAnswer: null });
});
