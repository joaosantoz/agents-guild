import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaudeBackground } from "../server/adapters/claude/background.ts";
import { afterLine } from "../server/adapters/claude/works.ts";
import { createClaudeRest } from "../server/adapters/claude/rest.ts";
import { inTurn } from "../server/adapters/lines/turns.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Background, BackgroundReading } from "../server/core/ports/background.ts";
import { type BackgroundView, followBackground } from "../server/core/team/background.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { type Line, time } from "./conversation-kinds.ts";
import { rowsIn, temporaryFolder } from "./team-folders.ts";

const at = (second: number) => Date.parse(time(second));
const call = (id: string, description?: string): Line => ({ type: "assistant", timestamp: time(1), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "SECRET", ...(description !== undefined && { description }) } }] } });
const result = (id: string, toolUseResult: object, second = 2): Line => ({ type: "user", timestamp: time(second), message: { content: [{ type: "tool_result", tool_use_id: id, content: "SECRET" }] }, toolUseResult });
const command = (key: string, second = 2, description = `work ${key}`): readonly Line[] => [call(`call-${key}`, description), result(`call-${key}`, { backgroundTaskId: key, stdout: "" }, second)];
const agent = (key: string, second = 2) => result("agent", { status: "async_launched", agentId: key, description: `agent ${key}` }, second);
const resumed = (key: string, second: number) => result("send", { success: true, message: "x", resumedAgentId: key }, second);
const notice = (keys: readonly string[], status: string | null, summary = "x"): Line => ({ type: "queue-operation", operation: "enqueue", timestamp: time(9), content: `<task-notification>\n${keys.map((key) => `<task-id>${key}</task-id>\n`).join("")}${status === null ? "" : `<status>${status}</status>\n`}<summary>${summary}</summary>\n</task-notification>` });
const stopped = (key: string) => result("stop", { message: "Stopped", task_id: key, task_type: "local_bash", command: "SECRET" });
const textOf = (lines: readonly Line[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
type Found = Pick<BackgroundReading, "calls" | "works">;
const fold = (lines: readonly Line[], from: Found = { calls: [], works: [] }) => lines.reduce<Found>((found, line) => afterLine(found, line) ?? assert.fail("not known"), from);
const keysAfter = (...lines: readonly Line[]) => fold(lines).works.map(({ key }) => key);

test("a command and a subagent begin with their kind, their name and their time", () => {
  assert.deepEqual(fold([...command("a", 3), agent("b", 4), resumed("c", 5)]).works, [
    { key: "a", kind: "command", name: "work a", startedAtMilliseconds: at(3) },
    { key: "b", kind: "subagent", name: "agent b", startedAtMilliseconds: at(4) },
    { key: "c", kind: "subagent", name: null, startedAtMilliseconds: at(5) },
  ]);
});

test("a name has one line and up to 200 characters, and a command without a name never shows its text", () => {
  const nameOf = (description: string) => fold(command("a", 2, description)).works[0]?.name;
  assert.equal(nameOf("  two\n\tlines\u001b \u0000here "), "two lines here");
  assert.equal(nameOf("é😀".repeat(150)), "é😀".repeat(100));
  assert.equal(nameOf(" \n "), null);
  assert.equal(fold([call("one"), result("one", { backgroundTaskId: "a" })]).works[0]?.name, null);
});

test("each end that Claude Code writes takes the work away", () => {
  for (const status of ["completed", "failed", "killed", "stopped"]) assert.deepEqual(keysAfter(...command("a"), agent("b"), notice(["a"], status)), ["b"], status);
  assert.deepEqual(keysAfter(...command("a"), agent("b"), notice(["a", "b"], "stopped")), []);
  assert.deepEqual(keysAfter(...command("a"), agent("b"), stopped("a")), ["b"]);
  assert.deepEqual(keysAfter(agent("b"), { type: "attachment", attachment: { type: "task_status", taskId: "b", status: "completed" } }), []);
});

test("what isn't the end of an open work changes nothing", () => {
  const running: Line = { type: "attachment", attachment: { type: "task_status", taskId: "a", status: "running" } };
  const quoted = notice(["b"], "completed", "<task-id>a</task-id><status>failed</status>");
  const written: Line = { type: "user", timestamp: time(9), message: { content: String(notice(["a"], "completed").content) } };
  const removed = { ...notice(["a"], "completed"), operation: "remove" };
  const answer = result("other", { task_id: "a", stdout: "" });
  assert.deepEqual(keysAfter(...command("a"), running, quoted, written, removed, answer, notice(["a"], null), notice(["z"], "completed"), notice(["z"], "new")), ["a"]);
  assert.deepEqual(keysAfter(notice(["a"], "completed"), ...command("a")), ["a"]);
  assert.deepEqual(keysAfter({ ...agent("b"), isSidechain: true }), []);
});

test("a subagent that ended begins again when the bot writes to it", () => {
  assert.deepEqual(fold([agent("b", 2), notice(["b"], "completed"), resumed("b", 7)]).works, [{ key: "b", kind: "subagent", name: null, startedAtMilliseconds: at(7) }]);
});

test("the same piece read twice gives the same list, and a work that ended doesn't return", () => {
  const piece = [...command("a"), ...command("c"), agent("b"), notice(["a"], "completed"), stopped("c"), call("open", "still open")];
  const once = fold(piece);
  assert.deepEqual(once.works.map(({ key }) => key), ["b"]);
  assert.deepEqual(fold(piece, once), once);
});

test("of a call without a result only its id and its description are kept, up to 50, until the result", () => {
  assert.deepEqual(fold([call("one", "first"), call("two")]).calls, [{ id: "one", name: "first" }]);
  assert.deepEqual(fold([call("one", "first"), result("one", { stdout: "SECRET" })]).calls, []);
  const many = fold(Array.from({ length: 60 }, (_, index) => call(`c${index}`, "x"))).calls;
  assert.deepEqual([many.length, many[0]?.id, many.at(-1)?.id], [50, "c10", "c59"]);
});

const answer = (model: string, effort?: string, more: object = {}): Line => ({ type: "assistant", timestamp: time(3), message: { model, content: [] }, ...(effort && { effort }), ...more });

type Bot = { readonly folder: string; readonly place: string };

async function world(context: TestContext, change: (files: Background) => Background = (files) => files) {
  const root = temporaryFolder(context);
  const place = join(root, ".claude", "projects");
  const clock = { now: Date.now() + 60_000 };
  const team = await openTeam({ rules: deliveryRules, folder: join(root, "team"), now: () => clock.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  const addBot = (name: string, kind: string): Bot => {
    const folder = join(root, name);
    mkdirSync(folder);
    assert.equal(team.store.createBot({ project: 1, name, agent: kind, folder, description: "", reusesFolder: false }, clock.now).kind, "created");
    const files = join(place, folder.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(files, { recursive: true });
    return { folder, place: files };
  };
  const bot = addBot("maple", "claude");
  const pathOf = (conversation: string) => join(bot.place, `${conversation}.jsonl`);
  const saves = context.mock.method(team.background, "save");
  const errors: unknown[] = [];
  const files = change(createClaudeBackground(root));
  const rest = createClaudeRest(root);
  const restingSince = context.mock.method(rest, "restingSince");
  const start = () => {
    let next: (() => void) | null = null;
    let changes = 0;
    const waits: number[] = [];
    const rests: number[] = [];
    let looked = Promise.withResolvers<void>();
    const follower = followBackground({
      store: team.background,
      programs: new Map([["claude", { background: files, rest }], ["other", {}]]),
      now: () => clock.now,
      after: (milliseconds, run) => {
        waits.push(milliseconds);
        next = run;
        looked.resolve();
        return () => void (next = null);
      },
      onChange: () => void (changes += 1),
      onRest: (id) => void rests.push(id),
      onError: (_bot, error) => void errors.push(error),
    });
    const look = async () => {
      looked = Promise.withResolvers();
      const run = next ?? follower.start;
      next = null;
      run();
      await looked.promise;
    };
    const view = (id = 1): BackgroundView => follower.viewOf(id, team.sessions.bot(id)?.session?.id ?? null);
    const names = () => {
      const seen = view();
      return seen.kind === "known" ? seen.works.map(({ name }) => name) : "not known";
    };
    const isAtRest = () => follower.isAtRest(1, team.sessions.bot(1)?.session?.id ?? 0);
    return { follower, look, view, names, waits, rests, isAtRest, changes: () => changes, isWaiting: () => next !== null };
  };
  const open = async (follower: ReturnType<typeof start>["follower"], conversation: string, id = 1) => {
    const known = team.sessions.bot(id) ?? assert.fail();
    const follow = await follower.prepare(known, conversation);
    const session = team.sessions.begin(id, conversation, clock.now);
    follow(session);
    return session;
  };
  const add = (conversation: string, ...lines: readonly Line[]) => appendFileSync(pathOf(conversation), textOf(lines));
  const arrives = (session: number, conversation: string) => {
    clock.now = Date.now() + 120_000;
    team.sessions.saveConversation(session, conversation, clock.now);
  };
  return { root, team, clock, addBot, pathOf, saves, errors, restingSince, start, open, add, arrives };
}

// The files are created now, so a session that begins in the past is older than each new file, as in a real one.
const past = (clock: { now: number }) => void (clock.now = Date.now() - 1000);

test("a work appears until it ends, and the time that passes changes nothing", async (context) => {
  const { clock, start, open, add, saves } = await world(context);
  past(clock);
  const { follower, look, view, changes, waits } = start();
  await open(follower, "one");
  await look();
  assert.deepEqual([view(), changes()], [{ kind: "known", total: 0, works: [], keys: [] }, 1]);
  add("one", ...command("a", 3));
  await look();
  assert.deepEqual([view(), changes()], [{ kind: "known", total: 1, works: [{ kind: "command", name: "work a", startedAtMilliseconds: at(3) }], keys: ["a"] }, 2]);
  const written = saves.mock.callCount();
  clock.now += 600_000;
  await look();
  await look();
  assert.deepEqual([changes(), saves.mock.callCount(), new Set(waits)], [2, written, new Set([5000])]);
  add("one", notice(["a"], "completed"));
  await look();
  assert.deepEqual([view(), changes()], [{ kind: "known", total: 0, works: [], keys: [] }, 3]);
});

test("the model in use comes from the last answer of the bot, and stays after a restart", async (context) => {
  const { team, clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, changes } = start();
  const used = () => team.models.state(1)?.used;
  await open(follower, "one");
  await look();
  assert.equal(used(), null);
  add("one", answer("first", "high"), answer("second", "low"), answer("<synthetic>"), answer("subagent", "max", { isSidechain: true }), { type: "user", message: { model: "typed" } });
  await look();
  assert.deepEqual(used(), { model: "second", effort: "low" });
  const seen = changes();
  add("one", answer("second", "low"));
  await look();
  assert.equal(changes(), seen);
  add("one", answer("third"));
  await look();
  assert.deepEqual([used(), changes()], [{ model: "third", effort: null }, seen + 1]);
  follower.stop();
  add("one", ...command("a"));
  await start().look();
  assert.deepEqual(used(), { model: "third", effort: null });
});

test("the page receives the 20 oldest works and how many there are", async (context) => {
  const { clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, view } = start();
  await open(follower, "one");
  add("one", ...Array.from({ length: 25 }, (_, index) => command(`k${index}`, 30 - index)).flat());
  await look();
  const seen = view();
  assert.ok(seen.kind === "known");
  assert.deepEqual([seen.total, seen.works.length, seen.works[0]?.name, seen.works.at(-1)?.name], [25, 20, "work k24", "work k5"]);
  assert.deepEqual(Object.keys(seen.works[0] ?? {}).toSorted(), ["kind", "name", "startedAtMilliseconds"]);
  assert.deepEqual(seen.keys.toSorted(), Array.from({ length: 25 }, (_, index) => `k${index}`).toSorted());
});

test("a conversation that returns shows nothing of before, also when its last line was cut", async (context) => {
  const { clock, start, open, add, pathOf } = await world(context);
  add("one", ...command("old"));
  appendFileSync(pathOf("one"), JSON.stringify(notice(["old"], "completed")).slice(0, 40));
  const { follower, look, names } = start();
  await open(follower, "one");
  await look();
  assert.deepEqual(names(), []);
  appendFileSync(pathOf("one"), "\n");
  add("one", notice(["old"], "stopped"), ...command("new"));
  await look();
  assert.deepEqual(names(), ["work new"]);
  assert.ok(clock.now > 0);
});

test("a line that was being written when the session opened is read whole", async (context) => {
  const { start, open, pathOf } = await world(context);
  const [made = "", began = ""] = textOf(command("a")).split(/(?<=\n)/);
  writeFileSync(pathOf("one"), made + began.slice(0, 30));
  const { follower, look, view } = start();
  await open(follower, "one");
  await look();
  appendFileSync(pathOf("one"), began.slice(30));
  await look();
  const seen = view();
  assert.deepEqual(seen.kind === "known" && seen.works.map(({ name }) => name), [null]);
});

test("after a restart the server goes on from where it was, with the same list", async (context) => {
  const { clock, start, open, add, pathOf } = await world(context);
  past(clock);
  const first = start();
  await open(first.follower, "one");
  add("one", ...command("a"), ...command("b"));
  await first.look();
  add("one", call("late", "named before"));
  await first.look();
  first.follower.stop();
  assert.equal(first.isWaiting(), false);
  const before = first.view();
  add("one", notice(["a"], "completed"), result("late", { backgroundTaskId: "c" }, 9));
  const second = start();
  assert.equal(second.names(), "not known");
  await second.look();
  assert.deepEqual([before.kind === "known" && before.total, second.names()], [2, ["work b", "named before"]]);
  assert.ok(statSync(pathOf("one")).size > 0);
});

test("the position is saved at most every 30 seconds, and a list that changed at once", async (context) => {
  const { root, clock, start, open, add, saves } = await world(context);
  past(clock);
  const { follower, look } = start();
  await open(follower, "one");
  add("one", { type: "user", message: { content: "SECRET" } });
  await look();
  const before = saves.mock.callCount();
  for (let turn = 0; turn < 5; turn += 1) {
    clock.now += 5000;
    add("one", call(`c${turn}`, "x"));
    await look();
  }
  assert.equal(saves.mock.callCount(), before);
  clock.now += 5000;
  await look();
  assert.equal(saves.mock.callCount(), before + 1);
  add("one", ...command("a"));
  await look();
  assert.equal(saves.mock.callCount(), before + 2);
  assert.ok(!JSON.stringify(rowsIn(join(root, "team", "team.db"), "select * from background")).includes("SECRET"));
});

test("a new conversation in the folder makes it not known, until a message shows which one is right", async (context) => {
  const { clock, start, open, add, arrives } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"));
  await look();
  assert.deepEqual(names(), ["work a"]);
  add("other", { type: "user" });
  await look();
  assert.equal(names(), "not known");
  arrives(session, "one");
  await look();
  assert.deepEqual(names(), ["work a"]);
  add("other", ...command("of the user"));
  add("one", ...command("b"));
  await look();
  assert.deepEqual(names(), ["work a", "work b"]);
});

test("after /clear the open works go on in the new conversation", async (context) => {
  const { clock, start, open, add, arrives } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"));
  await look();
  add("one", ...command("b"));
  add("two", ...command("c"));
  arrives(session, "two");
  await look();
  assert.deepEqual(names(), ["work a", "work b", "work c"]);
  add("two", notice(["a"], "completed"), stopped("b"));
  await look();
  assert.deepEqual(names(), ["work c"]);
});

test("a conversation that can't be followed is not known until the bot opens again", async (context) => {
  const ways: Readonly<Record<string, (place: Awaited<ReturnType<typeof world>>, session: number) => void>> = {
    "an older conversation": ({ arrives }, session) => arrives(session, "older"),
    "another conversation between the two": ({ add, arrives }, session) => {
      add("two", ...command("lost"));
      add("three", { type: "user" });
      arrives(session, "three");
    },
    "a file that shrank": ({ pathOf }) => truncateSync(pathOf("one"), 10),
    "a file with other content": ({ pathOf }) => writeFileSync(pathOf("one"), textOf([...command("x"), ...command("y"), ...command("z")])),
    "a start without its id": ({ add }) => add("one", result("x", { backgroundTaskId: 5 })),
    "a subagent without its id": ({ add }) => add("one", result("x", { status: "async_launched" })),
    "a start without its time": ({ add }) => add("one", { ...result("x", { backgroundTaskId: "q" }), timestamp: "soon" }),
    "an end that isn't known": ({ add }) => add("one", notice(["a"], "paused")),
  };
  for (const [way, happens] of Object.entries(ways)) {
    await context.test(way, async (inside) => {
      const place = await world(inside);
      place.add("older", { type: "user" });
      await later();
      place.clock.now = Date.now();
      await later();
      const { follower, look, names } = place.start();
      const session = await place.open(follower, "one");
      place.add("one", ...command("a"));
      await look();
      assert.deepEqual(names(), ["work a"]);
      happens(place, session);
      await look();
      assert.equal(names(), "not known");
      place.arrives(session, "one");
      await look();
      const again = place.start();
      await again.look();
      assert.equal(again.names(), "not known");
    });
  }
});

test("a reading that fails is not known, says it once, and returns by itself", async (context) => {
  let fails = false;
  const { clock, start, open, add, errors } = await world(context, (files) => ({ ...files, read: (...asked) => (fails ? Promise.reject(new Error("no")) : files.read(...asked)) }));
  past(clock);
  const { follower, look, names } = start();
  await open(follower, "one");
  add("one", ...command("a"));
  await look();
  fails = true;
  await look();
  await look();
  assert.deepEqual([names(), errors.length], ["not known", 1]);
  fails = false;
  await look();
  assert.deepEqual(names(), ["work a"]);
});

test("a save that fails is tried again", async (context) => {
  const { clock, start, open, add, saves, team } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  const session = await open(follower, "one");
  await look();
  add("one", ...command("a"));
  saves.mock.mockImplementationOnce(() => assert.fail("disk"));
  await look();
  assert.deepEqual(team.background.saved(session)?.works, []);
  await look();
  assert.deepEqual([names(), team.background.saved(session)?.works.length], [["work a"], 1]);
});

test("the end of the session clears its list, also in the database", async (context) => {
  const { root, team, clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, view } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"), call("late", "x"));
  await look();
  team.sessions.end(session, clock.now, null);
  assert.deepEqual(view(), { kind: "known", total: 0, works: [], keys: [] });
  assert.deepEqual(rowsIn(join(root, "team", "team.db"), "select calls, works, conversation from background"), [["[]", "[]", null]]);
  team.background.save(session, { conversation: "one", position: null, provenAtMilliseconds: 1, calls: [], works: [] });
  assert.equal(team.background.saved(session), null);
  await open(follower, "one");
  assert.deepEqual(view(), { kind: "known", total: 0, works: [], keys: [] });
});

test("not known: a session of before this change, and an agent that doesn't tell it", async (context) => {
  const { team, clock, addBot, start, open, add } = await world(context);
  const other = addBot("pebble", "other");
  past(clock);
  const { follower, look, view } = start();
  team.sessions.begin(1, "one", clock.now);
  add("one", ...command("a"));
  await open(follower, "one", 2);
  await look();
  assert.deepEqual([view(1), view(2)], [{ kind: "notKnown" }, { kind: "notKnown" }]);
  assert.ok(other.folder);
});

test("when nothing grew no file is opened, and a bot that is off isn't looked at", async (context) => {
  const asked: string[] = [];
  const { team, clock, start, open, add } = await world(context, (files) => ({ ...files, read: (folder, from) => (asked.push("read"), files.read(folder, from)) }));
  past(clock);
  const { follower, look } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"));
  await look();
  const files = (await import("node:fs/promises")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const { mock } = context.mock.method(files, "open");
  syncBuiltinESMExports();
  context.after(() => (mock.restore(), syncBuiltinESMExports()));
  await look();
  assert.equal(mock.callCount(), 0);
  team.sessions.end(session, clock.now, null);
  asked.length = 0;
  await look();
  assert.deepEqual(asked, []);
});

test("a long growth is read in steps, and the queue and the page go first", async (context) => {
  const { root, clock, start, open, add, pathOf } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  await open(follower, "one");
  const filler: Line = { type: "user", message: { content: "x".repeat(1000) } };
  add("one", ...command("a"), ...Array.from({ length: 1500 }, () => filler), ...command("b"), notice(["a"], "completed"));
  const order: string[] = [];
  const reading = look().then(() => order.push("background"));
  const busy = inTurn("queue", async () => void order.push("queue"));
  const page = inTurn("page", async () => void order.push("page"));
  await Promise.all([reading, busy, page]);
  assert.deepEqual([order.at(-1), names()], ["background", ["work b"]]);
  const step = await createClaudeBackground(root).read(join(root, "maple"), { conversation: "one", position: null, provenAtMilliseconds: 0, calls: [], works: [] });
  assert.ok(step.kind === "read" && step.hasMore && Number(step.reading.position?.split(":")[0]) <= 256 * 1024);
  assert.ok(statSync(pathOf("one")).size > 1024 * 1024);
});

test("the background waits for every other reading", async () => {
  const order: string[] = [];
  const say = (kind: "queue" | "page" | "background") => inTurn(kind, async () => void order.push(kind));
  const first = Promise.withResolvers<void>();
  const busy = inTurn("page", () => first.promise);
  const all = [say("background"), say("page"), say("queue")];
  first.resolve();
  await Promise.all([busy, ...all]);
  assert.deepEqual(order, ["queue", "page", "background"]);
});

test("a folder without conversations has nothing new, and an empty name isn't a file", async (context) => {
  const root = temporaryFolder(context);
  const files = createClaudeBackground(root);
  assert.deepEqual(await files.createdAfter(join(root, "none"), 0), []);
  assert.equal(await files.endOf(join(root, "none"), "one"), null);
  await assert.rejects(files.endOf(root, "../one"));
  rmSync(join(root, "none"), { recursive: true, force: true });
});

const later = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a file of the user from before the last message doesn't get in the way of a later /clear", async (context) => {
  const { team, clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  const session = await open(follower, "one");
  const arrivesNow = async (conversation: string) => {
    await later();
    team.sessions.saveConversation(session, conversation, Date.now());
    await later();
    await look();
  };
  add("one", ...command("a"));
  add("other", { type: "user" });
  await arrivesNow("one");
  add("two", ...command("b"));
  await arrivesNow("two");
  assert.deepEqual(names(), ["work a", "work b"]);
});

test("a session that wasn't followed from its start never shows the work of the one before", async (context) => {
  const { team, clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, view, names } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"));
  await look();
  assert.deepEqual(names(), ["work a"]);
  team.sessions.end(session, clock.now, null);
  team.sessions.begin(1, "one", clock.now);
  assert.deepEqual(view(), { kind: "notKnown" });
  await look();
  assert.deepEqual(view(), { kind: "notKnown" });
});

test("a session that another run of the server prepared is followed from its own position", async (context) => {
  const { root, team, clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, names } = start();
  const session = await open(follower, "one");
  add("one", ...command("a"));
  await look();
  team.sessions.end(session, clock.now, null);
  const position = await createClaudeBackground(root).endOf(join(root, "maple"), "one");
  team.background.save(team.sessions.begin(1, "one", clock.now), { conversation: "one", position, provenAtMilliseconds: clock.now, calls: [], works: [] });
  add("one", ...command("b"));
  await look();
  assert.deepEqual(names(), ["work b"]);
});

test("a stop waits for the look that began, and nothing reads the files or tells an error after it", async (context) => {
  const reading = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<void>();
  let isSlow = false;
  let reads = 0;
  const { root, clock, start, open, errors } = await world(context, (files) => ({
    ...files,
    createdAfter: async (...given) => {
      reads += 1;
      return files.createdAfter(...given);
    },
    read: async (...given) => {
      reads += 1;
      if (isSlow) {
        reading.resolve();
        await slow.promise;
      }
      return files.read(...given);
    },
  }));
  past(clock);
  const { follower, look, waits } = start();
  await open(follower, "one");
  await look();
  isSlow = true;
  void look();
  await reading.promise;
  const looks = waits.length;
  let isOver = false;
  const stopping = follower.stop().then(() => void (isOver = true));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(isOver, false);
  slow.resolve();
  await stopping;
  const readBefore = reads;
  rmSync(join(root, ".claude"), { recursive: true });
  await follower.lookNow(1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([errors, reads, waits.length], [[], readBefore, looks]);
});

test("nothing is looked at after a stop in the middle of a look", async (context) => {
  const { clock, start, open } = await world(context);
  past(clock);
  const { follower, waits } = start();
  await open(follower, "one");
  follower.start();
  follower.stop();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(waits, []);
});

test("a reading of the background gives way to a page that was asked after it", async (context) => {
  const { root, add } = await world(context);
  add("one", ...command("a"));
  const order: string[] = [];
  const first = Promise.withResolvers<void>();
  const busy = inTurn("queue", () => first.promise);
  const reading = createClaudeBackground(root).read(join(root, "maple"), { conversation: "one", position: null, provenAtMilliseconds: 0, calls: [], works: [] }).then(() => order.push("background"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const page = inTurn("page", async () => void order.push("page"));
  first.resolve();
  await Promise.all([busy, reading, page]);
  assert.deepEqual(order, ["page", "background"]);
});

test("a file created right after the folder was listed is found, and a quiet folder isn't listed again", async (context) => {
  const { root, pathOf, add } = await world(context);
  const files = createClaudeBackground(root);
  const place = join(pathOf("one"), "..");
  const created = async () => (await files.createdAfter(join(root, "maple"), 0)).map(({ conversation }) => conversation);
  const changedAt = (milliseconds: number) => utimesSync(place, new Date(milliseconds), new Date(milliseconds));
  const recent = Math.floor(Date.now());
  changedAt(recent);
  assert.deepEqual(await created(), []);
  add("one", { type: "user" });
  changedAt(recent);
  assert.deepEqual(await created(), ["one"]);
  changedAt(recent - 60_000);
  assert.deepEqual(await created(), ["one"]);
  add("two", { type: "user" });
  changedAt(recent - 60_000);
  assert.deepEqual(await created(), ["one"]);
  add("three", { type: "user" });
  assert.deepEqual((await created()).toSorted(), ["one", "three", "two"]);
});

const blob = (length: number) => ({ type: "api-request-blob", data: "x".repeat(length) });
const longLines: Readonly<Record<string, readonly Line[]>> = {
  "one line longer than a step": [blob(300_000)],
  "a step with only long lines": Array.from({ length: 5 }, () => blob(100_000)),
};
Object.entries(longLines).forEach(([name, lines]) => {
  test(`a reading passes lines that aren't used and finds the start after them: ${name}`, async (context) => {
    let steps = 0;
    const { clock, start, open, add } = await world(context, (files) => ({
      ...files,
      read: (folder, from) => {
        steps += 1;
        return steps > 20 ? assert.fail("the reading never ends") : files.read(folder, from);
      },
    }));
    past(clock);
    const { follower, look, names } = start();
    await open(follower, "one");
    add("one", ...lines, ...command("a"));
    await look();
    assert.deepEqual(names(), ["work a"]);
  });
});

test("the position passes a growth without used lines, and stays before a line that is still cut", async (context) => {
  const { root, add, pathOf } = await world(context);
  const files = createClaudeBackground(root);
  const read = async (position: string | null) => {
    const step = await files.read(join(root, "maple"), { conversation: "one", position, provenAtMilliseconds: 0, calls: [], works: [] });
    return step.kind === "read" ? { position: step.reading.position, hasMore: step.hasMore } : assert.fail("not known");
  };
  add("one", blob(100_000));
  const { size } = statSync(pathOf("one"));
  const first = await read(null);
  assert.deepEqual([Number(first.position?.split(":")[0]), first.hasMore], [size, false]);
  appendFileSync(pathOf("one"), JSON.stringify(blob(300_000)).slice(0, -5));
  assert.deepEqual(await read(first.position), first);
});

test("a look of the session before that ends late doesn't take the place of the new one", async (context) => {
  const late = Promise.withResolvers<void>();
  let waits = false;
  const { team, clock, start, open } = await world(context, (files) => ({ ...files, read: async (folder, from) => (waits && (await late.promise), files.read(folder, from)) }));
  past(clock);
  const { follower, look, view } = start();
  const session = await open(follower, "one");
  await look();
  waits = true;
  const looking = look();
  team.sessions.end(session, clock.now, null);
  await open(follower, "one");
  late.resolve();
  await looking;
  assert.deepEqual(view(), { kind: "known", total: 0, works: [], keys: [] });
});

const answered = (second: number): Line => ({ type: "assistant", timestamp: time(second), message: { content: [{ type: "text", text: "answer" }], stop_reason: "end_turn" } });
const asked: Line = { type: "user", timestamp: time(8), message: { content: "go" } };

test("a bot with only work in the background is at rest, and each look tells it again", async (context) => {
  const { clock, start, open, add, restingSince } = await world(context);
  past(clock);
  const { follower, look, rests, isAtRest } = start();
  await open(follower, "one");
  add("one", answered(1));
  await look();
  assert.deepEqual([isAtRest(), restingSince.mock.callCount()], [false, 0]);
  add("one", ...command("a"));
  await look();
  assert.equal(isAtRest(), false);
  add("one", answered(5));
  await look();
  await look();
  assert.deepEqual([isAtRest(), rests, restingSince.mock.callCount(), follower.isAtRest(1, 99)], [true, [1, 1], 2, false]);
  add("one", asked, answered(9));
  await look();
  assert.deepEqual([isAtRest(), rests], [true, [1, 1, 1]]);
  add("one", asked);
  await look();
  assert.equal(isAtRest(), false);
  add("one", answered(9), notice(["a"], "completed"));
  await look();
  assert.deepEqual([isAtRest(), rests], [false, [1, 1, 1]]);
});

test("the end of a turn needs 2 s without anything after it", async (context) => {
  const { clock, start, open, add } = await world(context);
  past(clock);
  const { follower, look, rests, isAtRest } = start();
  await open(follower, "one");
  add("one", ...command("a"), { ...answered(5), timestamp: new Date(clock.now).toISOString() });
  clock.now += 1999;
  await look();
  assert.deepEqual([isAtRest(), rests], [false, []]);
  clock.now += 1;
  await look();
  assert.deepEqual([isAtRest(), rests], [true, [1]]);
});

test("the look before a send reads the present file, and a reading that fails says no", async (context) => {
  let isBroken = false;
  const { clock, start, open, add } = await world(context, (files) => ({ ...files, read: (folder, from) => (isBroken ? Promise.reject(new Error("a moment")) : files.read(folder, from)) }));
  past(clock);
  const { follower, look, isAtRest } = start();
  await open(follower, "one");
  assert.equal(await follower.lookForRest(1), false);
  add("one", ...command("a"), answered(5));
  await look();
  assert.equal(await follower.lookForRest(1), true);
  add("one", asked);
  assert.equal(await follower.lookForRest(1), false);
  add("one", answered(9));
  assert.equal(await follower.lookForRest(1), true);
  isBroken = true;
  assert.deepEqual([await follower.lookForRest(1), isAtRest()], [false, false]);
  isBroken = false;
  assert.equal(await follower.lookForRest(1), true);
  add("one", notice(["a"], "completed"));
  assert.equal(await follower.lookForRest(1), false);
});

test("a server that starts again knows that the bot is at rest", async (context) => {
  const { clock, start, open, add } = await world(context);
  past(clock);
  const first = start();
  await open(first.follower, "one");
  add("one", ...command("a"), answered(5));
  await first.look();
  first.follower.stop();
  const { look, isAtRest, rests } = start();
  await look();
  assert.deepEqual([first.isAtRest(), isAtRest(), rests], [false, true, [1]]);
});

test("the end of a turn is known also without work in the background, and not when the bot may be in another conversation", async (context) => {
  const { clock, start, open, add, restingSince } = await world(context);
  past(clock);
  const { follower } = start();
  assert.equal(await follower.hasEnded(1), false);
  await open(follower, "one");
  add("one", answered(5));
  assert.equal(await follower.hasEnded(1), true);
  add("one", asked);
  assert.equal(await follower.hasEnded(1), false);
  const justNow = new Date(clock.now - 1999).toISOString();
  add("one", { ...answered(9), timestamp: justNow });
  assert.equal(await follower.hasEnded(1), false);
  clock.now += 1;
  assert.equal(await follower.hasEnded(1), true);
  const readings = restingSince.mock.callCount();
  add("two", answered(9));
  assert.equal(await follower.hasEnded(1), false);
  assert.equal(restingSince.mock.callCount(), readings);
});
