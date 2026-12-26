import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { createAntigravityBackground } from "../server/adapters/antigravity/background.ts";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import type { BackgroundReading, OpenSession } from "../server/core/ports/background.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { followBackground } from "../server/core/team/background.ts";
import { stoppedSinceOf } from "../server/core/team/rules.ts";
import { temporaryFolder } from "./team-folders.ts";

const [first, second] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"] as const;
const answer = (model?: string) => ({ type: "PLANNER_RESPONSE", status: "DONE", content: "made-up answer", model });

function world(context: TestContext) {
  const home = temporaryFolder(context);
  const root = join(home, ".gemini", "antigravity-cli");
  const folder = join(home, "ant");
  [root, folder].forEach((path) => mkdirSync(path, { recursive: true }));
  const pathOf = (conversation: string) => join(root, "brain", conversation, ".system_generated", "logs", "transcript_full.jsonl");
  const add = (conversation: string, ...lines: readonly object[]) => {
    mkdirSync(dirname(pathOf(conversation)), { recursive: true });
    appendFileSync(pathOf(conversation), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  };
  const history = (conversationId: string) => appendFileSync(join(root, "history.jsonl"), `${JSON.stringify({ workspace: folder, conversationId })}\n`);
  return { folder, add, history, pathOf, files: createAntigravityBackground(createAntigravityPlaces(home)) };
}

const from = (changes: Partial<BackgroundReading> = {}): BackgroundReading => ({ conversation: first, position: null, provenAtMilliseconds: 0, calls: [], works: [], ...changes });

test("the model in use is the one of the last answer, and other lines and a file that doesn't exist change nothing", async (context) => {
  const { folder, add, files } = world(context);
  const read = async (reading: BackgroundReading) => {
    const step = await files.read(folder, reading);
    return step.kind === "read" ? step.reading : assert.fail("not known");
  };
  assert.deepEqual(await read(from()), from());
  add(first, answer("gemini-4-neon-high"), { type: "CHECKPOINT", model: "other-low" }, { type: "USER_INPUT", content: '"PLANNER_RESPONSE"', model: "other-low" });
  const known = await read(from());
  assert.deepEqual(known.used, { model: "gemini-4-neon", effort: "high" });
  add(first, answer());
  const next = await read(known);
  assert.deepEqual(next.used, known.used);
  add(first, answer("gemini-4-hydrogen-low"));
  assert.deepEqual((await read(next)).used, { model: "gemini-4-hydrogen", effort: "low" });
});

test("a conversation that resumes is read from its end, and another file in the same place isn't known", async (context) => {
  const { folder, add, files } = world(context);
  assert.equal(await files.endOf(folder, first), null);
  add(first, answer("gemini-4-neon-high"));
  const position = await files.endOf(folder, first);
  const step = await files.read(folder, from({ position }));
  assert.ok(step.kind === "read" && step.reading.used === undefined);
  assert.equal((await files.read(folder, from({ position: "5:0000000000000000" }))).kind, "notKnown");
});

test("a new conversation of the folder is found also after the history was already read", async (context) => {
  const { folder, add, history, files, pathOf } = world(context);
  const created = async (after: number) => (await files.createdAfter(folder, after)).map(({ conversation }) => conversation);
  add(first, answer());
  history(first);
  assert.deepEqual(await created(0), [first]);
  add(second, answer());
  assert.deepEqual(await created(0), [first]);
  history(second);
  assert.deepEqual(await created(0), [first, second]);
  assert.deepEqual(await created(statSync(pathOf(second)).birthtimeMs + 1), []);
});

const since = (state: string, isLive = true) => stoppedSinceOf({ isLive, status: { state }, statusChangedAtMilliseconds: 7 } as unknown as Terminal);

test("only a terminal that finished or waits for a message is stopped", () => {
  assert.deepEqual(["idle", "done", "working", "blocked", "error", "unknown"].map((state) => since(state)), [7, 7, null, null, null, null]);
  assert.equal(since("done", false), null);
  assert.equal(stoppedSinceOf({ isLive: true, status: null, statusChangedAtMilliseconds: 7 }), null);
});

test("there is no work in the background only after the agent was stopped for 2 seconds", async (context) => {
  const { folder, files, add, history } = world(context);
  const clock = { now: 10_000 };
  const hc: { since: number | null } = { since: null };
  let session: OpenSession = { id: 5, bot: 1, agent: "quiet", folder, conversation: first, provenAtMilliseconds: clock.now };
  const saved = new Map<number, BackgroundReading | null>();
  let changes = 0;
  const follower = followBackground({
    store: { openSessions: () => [session], saved: (id) => saved.get(id) ?? null, save: (id, reading) => void saved.set(id, reading) },
    programs: new Map([["quiet", { background: files }]]),
    stoppedSince: () => hc.since,
    now: () => clock.now,
    after: () => () => undefined,
    onChange: () => void (changes += 1),
    onError: (_bot, error) => assert.fail(String(error)),
  });
  (await follower.prepare({ id: 1, agent: "quiet", folder }, first))(5);
  const view = () => follower.viewOf(1, 5);
  const nothing = { kind: "known", total: 0, works: [], keys: [] };
  const notYet = { kind: "notKnown", whenStopped: true };
  assert.deepEqual(view(), notYet);
  hc.since = clock.now;
  clock.now += 1999;
  assert.deepEqual(view(), notYet);
  await follower.lookNow(1);
  const before = changes;
  clock.now += 1;
  assert.deepEqual(view(), nothing);
  await follower.lookNow(1);
  assert.equal(changes, before + 1, "the page is told");
  assert.deepEqual(follower.viewOf(1, 5, clock.now - 1), notYet, "the reading of now wins over the list");
  assert.deepEqual(follower.viewOf(1, 5, null), notYet);
  hc.since = null;
  assert.deepEqual(view(), notYet);
  // The first message shows which conversation Antigravity made.
  add(second, answer("gemini-4-neon-high"));
  history(second);
  clock.now = Date.now() + 5000;
  hc.since = 0;
  await follower.lookNow(1);
  assert.deepEqual(view(), { kind: "notKnown" }, "a conversation that nobody proved");
  session = { ...session, conversation: second, provenAtMilliseconds: clock.now };
  await follower.lookNow(1);
  assert.deepEqual([view(), saved.get(5)?.used], [nothing, { model: "gemini-4-neon", effort: "high" }]);
  await follower.stop();
});
