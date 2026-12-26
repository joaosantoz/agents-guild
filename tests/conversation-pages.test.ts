import assert from "node:assert/strict";
import { appendFileSync, renameSync, statSync, truncateSync } from "node:fs";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { type Conversations, type Entry, pageLimits } from "../server/core/ports/conversations.ts";
import { claude, devin, droid, droidLine, filesOf, type Kind, type Line, short, since, text, time, world } from "./conversation-kinds.ts";

const turns = (kind: Kind, first: number, count: number, length = 8000): readonly Line[] =>
  Array.from({ length: count }, (_item, index) => first + index).flatMap((number) => [kind.received(`question ${number} é`, time(number)), kind.toolResult("x".repeat(number % 7 ? 100 : 90_000)), ...kind.reply(`answer ${number} ${"y".repeat(length)}`)]);

const outputs = (name: string) => Array.from({ length: 40 }, (_item, index) => claude.toolResult(`${"x".repeat(100_000)} ${name} ${index}`));

async function readForward(conversations: Conversations, folder: string): Promise<readonly Entry[]> {
  const entries: Entry[] = [];
  let next: { readonly position: string | null; readonly hasMore: boolean } = { position: null, hasMore: true };
  while (next.hasMore) {
    const reading = await conversations.read(folder, "one", next.position);
    entries.push(...reading.entries);
    next = reading;
  }
  return entries;
}

async function readBack(conversations: Conversations, folder: string, from: string | null, between: (count: number) => void = () => undefined) {
  const pages: (readonly Entry[])[] = [];
  let position = from;
  do {
    const page = await conversations.readPage(folder, "one", position, "back");
    assert.equal(page.startsAgain, false);
    pages.unshift(page.entries);
    between(pages.length);
    position = page.older;
  } while (position !== null);
  return { entries: pages.flat(), count: pages.length };
}

async function readOn(conversations: Conversations, folder: string, from: string) {
  const entries: Entry[] = [];
  let next = { newer: from, hasNewer: true };
  while (next.hasNewer) {
    const page = await conversations.readPage(folder, "one", next.newer, "on");
    assert.equal(page.startsAgain, false);
    entries.push(...page.entries);
    next = page;
  }
  return { entries, newer: next.newer };
}

[claude, droid, devin].forEach((kind) => {
  test(`${kind.name}: the parts read back are the entries read forward, once each`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", turns(kind, 0, 60));
    const forward = await readForward(conversations, folder);
    const { entries, count } = await readBack(conversations, folder, null);
    assert.equal(forward.length, 180);
    assert.deepEqual(entries, forward);
    assert.ok(count > 2);
    const last = await conversations.readPage(folder, "one", null, "back");
    assert.deepEqual([last.hasNewer, last.startsAgain, short(last.entries).at(-1)], [false, false, "ended complete"]);
  });

  test(`${kind.name}: the older parts and the new entries are still right when the agent writes between them`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", turns(kind, 0, 30, 20_000));
    const before = await readForward(conversations, folder);
    const { newer } = await conversations.readPage(folder, "one", null, "back");
    const { entries } = await readBack(conversations, folder, null, (count) => count < 3 && write("one", turns(kind, 0, 30 + count * 5, 20_000)));
    assert.deepEqual(entries, before);
    const news = await readOn(conversations, folder, newer);
    assert.deepEqual([...before, ...news.entries], await readForward(conversations, folder));
    assert.deepEqual((await conversations.readPage(folder, "one", news.newer, "on")).entries, []);
  });

  test(`${kind.name}: an empty conversation has a position from which its first message is read`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", []);
    const empty = await conversations.readPage(folder, "one", null, "back");
    assert.deepEqual([empty.entries, empty.older, empty.hasNewer, empty.startsAgain], [[], null, false, false]);
    write("one", [kind.received("first")]);
    const first = await conversations.readPage(folder, "one", empty.newer, "on");
    assert.deepEqual([short(first.entries), first.startsAgain, first.hasNewer], [["received first"], false, false]);
    assert.deepEqual((await conversations.readPage(folder, "one", empty.newer, "back")).entries, []);
  });

  test(`${kind.name}: a position that isn't of this conversation starts again from the last part, and says so`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", [kind.received("one"), kind.received("two")]);
    for (const position of ["", "5", "../one", "0:x", "999999:abcdefghijklmnop", "after:9:1"]) {
      for (const direction of ["back", "on"] as const) {
        const page = await conversations.readPage(folder, "one", position, direction);
        assert.deepEqual([short(page.entries), page.startsAgain, page.hasNewer], [["received one", "received two"], true, false], position);
      }
    }
  });

  test(`${kind.name}: a message longer than one part comes whole, alone, and the reading goes on`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    const long = "é".repeat(1024 * 1024);
    write("one", [kind.received("first"), kind.received(long), kind.received("last")]);
    const last = await conversations.readPage(folder, "one", null, "back");
    assert.deepEqual(short(last.entries), ["received last"]);
    const middle = await conversations.readPage(folder, "one", last.older, "back");
    assert.deepEqual(short(middle.entries), [`received ${long}`]);
    const first = await conversations.readPage(folder, "one", middle.older, "back");
    assert.deepEqual([short(first.entries), first.older], [["received first"], null]);
    assert.deepEqual(short((await readOn(conversations, folder, first.newer)).entries), [`received ${long}`, "received last"]);
  });

  test(`${kind.name}: one part looks at 8 MB at most, and doesn't end the conversation`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", [kind.received("first"), ...Array.from({ length: 20 }, () => kind.toolResult("x".repeat(1024 * 1024))), kind.received("last")]);
    const last = await conversations.readPage(folder, "one", null, "back");
    assert.deepEqual([short(last.entries), last.older === null], [["received last"], false]);
    const { entries, count } = await readBack(conversations, folder, null);
    assert.deepEqual(short(entries), ["received first", "received last"]);
    assert.ok(count > 2 && count < 7, `${count} parts`);
    const { newer } = await conversations.readPage(folder, "one", last.older, "back");
    assert.equal(newer, last.older);
  });
});

[claude, droid, devin].forEach((kind) => {
  test(`${kind.name}: a reading of what is new looks at 8 MB at most too`, async (context) => {
    const { write, conversations, folder } = world(context, kind);
    write("one", []);
    const { newer } = await conversations.readPage(folder, "one", null, "back");
    write("one", [...Array.from({ length: 12 }, () => kind.toolResult("x".repeat(1024 * 1024))), kind.received("last")]);
    const part = await conversations.readPage(folder, "one", newer, "on");
    assert.deepEqual([part.entries, part.hasNewer], [[], true]);
    assert.deepEqual(short((await readOn(conversations, folder, newer)).entries), ["received last"]);
  });
});

[claude, droid].forEach((kind) => {
  test(`${kind.name}: a file that was replaced or cut starts again from its last part, and says so`, async (context) => {
    const { write, pathOf, conversations, folder } = filesOf(context, kind);
    write("one", turns(kind, 0, 60));
    const { older, newer } = await conversations.readPage(folder, "one", null, "back");
    assert.ok(older);
    write("one", turns(kind, 100, 60));
    for (const [position, direction] of [[older, "back"], [newer, "on"]] as const) {
      const page = await conversations.readPage(folder, "one", position, direction);
      assert.deepEqual([page.startsAgain, page.hasNewer, short(page.entries).at(-3)], [true, false, "received question 159 é"]);
    }
    write("one", turns(kind, 0, 60));
    assert.equal((await conversations.readPage(folder, "one", older, "back")).startsAgain, false);
    truncateSync(pathOf("one"), 20_000);
    assert.equal((await conversations.readPage(folder, "one", older, "back")).startsAgain, true);
    assert.equal((await conversations.readPage(folder, "one", newer, "on")).startsAgain, true);
  });

  test(`${kind.name}: a line that is still being written appears once, when it is complete`, async (context) => {
    const { write, pathOf, conversations, folder } = filesOf(context, kind);
    write("one", [kind.received("one")]);
    const next = Buffer.from(`${JSON.stringify(kind.received("é".repeat(200_000)))}\n`);
    appendFileSync(pathOf("one"), next.subarray(0, 300_001));
    const page = await conversations.readPage(folder, "one", null, "back");
    assert.deepEqual([short(page.entries), page.hasNewer], [["received one"], false]);
    assert.deepEqual((await conversations.readPage(folder, "one", page.newer, "on")).entries, []);
    appendFileSync(pathOf("one"), next.subarray(300_001));
    assert.equal((await conversations.readPage(folder, "one", page.newer, "on")).entries.length, 1);
  });

  test(`${kind.name}: the message queue doesn't wait for more than one step of the page`, async (context) => {
    const { write, conversations, folder } = filesOf(context, kind);
    write("one", Array.from({ length: 80 }, () => kind.toolResult("x".repeat(100_000))));
    const steps: string[] = [];
    const { open } = files;
    const { mock } = context.mock.method(files, "open", async (...values: Parameters<typeof open>) => {
      steps.push("open");
      return open(...values);
    });
    syncBuiltinESMExports();
    context.after(() => {
      mock.restore();
      syncBuiltinESMExports();
    });
    const pages = [1, 2, 3].map(() => conversations.readPage(folder, "one", null, "back").then(() => steps.push("page")));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const before = steps.length;
    await conversations.find(folder, "missing", since);
    const during = steps.length - before;
    await Promise.all(pages);
    assert.ok(steps.length > 60, `${steps.length} steps`);
    assert.ok(during < 12, `${during} steps before the queue`);
  });
});

test("Droid: an ending without a time has the one of the line before, also when that line is in an older part", async (context) => {
  const { write, conversations, folder } = filesOf(context, droid);
  const ending = { type: "agent_turn_outcome", turnId: "t", reason: "completed" };
  const untimed = { type: "message", id: "u", message: { role: "assistant", content: text("z".repeat(pageLimits.characters)) } };
  write("one", [{ ...droidLine("user", text("first")), timestamp: time(3) }, { type: "other", content: "x".repeat(600_000) }, untimed, ending]);
  const last = await conversations.readPage(folder, "one", null, "back");
  assert.deepEqual(last.entries.map(({ kind, atMilliseconds }) => [kind, atMilliseconds - since]), [["ended", 3000]]);
  const { entries } = await readBack(conversations, folder, null);
  assert.deepEqual(entries, await readForward(conversations, folder));
});

test("Claude Code: a file replaced in the middle of a reading isn't mixed with the new one", async (context) => {
  const { write, pathOf, conversations, folder } = filesOf(context, claude);
  write("two", [claude.received("new"), ...outputs("new"), claude.received("newer")]);
  write("one", [claude.received("old"), ...outputs("old")]);
  const { open } = files;
  let count = 0;
  const { mock } = context.mock.method(files, "open", async (...values: Parameters<typeof open>) => {
    count += 1;
    if (count === 6) renameSync(pathOf("two"), pathOf("one"));
    return open(...values);
  });
  syncBuiltinESMExports();
  context.after(() => {
    mock.restore();
    syncBuiltinESMExports();
  });
  const page = await conversations.readPage(folder, "one", null, "back");
  assert.deepEqual([short(page.entries), page.startsAgain], [["received new", "received newer"], true]);
  assert.ok(statSync(pathOf("one")).size < pageLimits.scanned);
});

const resultOf = (toolUseResult: unknown, more: object = {}): Line => ({ ...(claude.toolResult("x") as object), toolUseResult, ...more }) as Line;

test("claude: a page has the answer to a question with its exact words, also one of the terminal, and the readers of the turns don't", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  const questions = [{ question: "Which color?" }, { question: "Which size?" }];
  write("one", [
    claude.received("ask"),
    resultOf({ questions, answers: { "Which color?": "Red, or\nnot", "Another?": "x" }, annotations: {} }),
    resultOf({ questions, answers: { "Which color?": "Blue" } }, { isSidechain: true }),
    resultOf("User rejected tool use"),
    resultOf({ stdout: "x", answers: {} }),
    resultOf({ questions: "x", answers: {} }),
  ]);
  const { entries } = await conversations.readPage(folder, "one", null, "back");
  assert.deepEqual(entries.flatMap((entry) => (entry.kind === "answered" ? [entry.parts] : [])), [[{ question: "Which color?", answer: "Red, or\nnot" }, { question: "Which size?", answer: null }]]);
  assert.ok(!(await readForward(conversations, folder)).some(({ kind }) => kind === "answered"));
});

test("claude: a page has the answer to a question in a line over 64 KB", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  const [question, answer] = ["Which color?", `Red ${"x".repeat(70_000)}`];
  write("one", [claude.received("ask"), resultOf({ questions: [{ question }], answers: { [question]: answer } })]);
  const { entries } = await conversations.readPage(folder, "one", null, "back");
  assert.deepEqual(entries.flatMap((entry) => (entry.kind === "answered" ? [entry.parts] : [])), [[{ question, answer }]]);
});
