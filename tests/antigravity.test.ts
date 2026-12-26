import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { createAntigravity, hasEmptyBox } from "../server/adapters/antigravity/agent.ts";
import { createAntigravityConversations } from "../server/adapters/antigravity/conversations.ts";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import type { Entry } from "../server/core/ports/conversations.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { temporaryFolder } from "./team-folders.ts";

const [first, second] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"] as const;
const typed = (text: string) => ({ type: "USER_INPUT", status: "DONE", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-01-01.\n</ADDITIONAL_METADATA>` });
const marked = (mark: string) => typed(`<guild id="${mark}" from="user">\nhello\n</guild>`);
const answer = (more: object = {}) => ({ type: "PLANNER_RESPONSE", status: "DONE", content: "made-up answer", ...more });
const calls = (...names: readonly string[]) => ({ type: "PLANNER_RESPONSE", status: "DONE", tool_calls: names.map((name) => ({ name, args: { Path: "/bots/ant/notes.txt" } })) });

function world(context: TestContext) {
  const home = temporaryFolder(context);
  const root = join(home, ".gemini", "antigravity-cli");
  const [ant, bay] = [join(home, "ant"), join(home, "bay")];
  [root, ant, bay].forEach((folder) => mkdirSync(folder, { recursive: true }));
  const history = (folder: string, conversationId?: string) => appendFileSync(join(root, "history.jsonl"), `${JSON.stringify({ display: "x", workspace: folder, conversationId })}\n`);
  const write = (conversation: string, ...lines: readonly object[]) => {
    const path = join(root, "brain", conversation, ".system_generated", "logs", "transcript_full.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines.map((line, step_index) => `${JSON.stringify({ step_index, created_at: "2026-01-01T00:00:05Z", ...line })}\n`).join(""));
  };
  return { home, ant, bay, history, write, conversations: createAntigravityConversations(home) };
}

test("a conversation is of a bot only with its folder in the history and the mark in a received text", async (context) => {
  const { ant, bay, history, write, conversations } = world(context);
  history(ant);
  history(ant, first);
  history(bay, second);
  write(first, marked("m1"), answer({ content: '<guild id="said" from="user">' }));
  write(second, marked("m2"), answer());
  const find = async (folder: string, mark: string) => (await conversations.find(folder, mark, 0))?.conversation ?? null;
  assert.deepEqual(await Promise.all([find(ant, "m1"), find(ant, "m2"), find(bay, "m2"), find(ant, "said")]), [first, null, second, null]);
});

test("the reading and the search go on after a line with a time before 1970, or without a real one", async (context) => {
  for (const created_at of ["0001-01-01T00:00:00Z", "1969-12-31T23:59:59Z", "soon"]) {
    const { ant, history, write, conversations } = world(context);
    history(ant, first);
    const lines = [answer(), { ...marked("m1"), created_at }];
    write(first, ...lines);
    const found = await conversations.find(ant, "m1", 0);
    assert.equal((await conversations.read(ant, first, found?.position ?? assert.fail())).entries.length, 1);
    const { position, entries } = await conversations.read(ant, first, null);
    assert.equal(entries.at(-1)?.atMilliseconds, Date.parse("2026-01-01T00:00:05.999Z"), "the time of the line before");
    write(first, ...lines, typed("later"));
    assert.equal((await conversations.read(ant, first, position)).entries.length, 1);
  }
});

test("the same mark in two conversations proves nothing", async (context) => {
  const { ant, history, write, conversations } = world(context);
  for (const id of [first, second]) {
    history(ant, id);
    write(id, marked("m1"));
  }
  assert.equal(await conversations.find(ant, "m1", 0), null);
});

test("an id in another form never becomes a path, and a conversation without a file isn't searched", async (context) => {
  const { home, ant, history, write } = world(context);
  const { fileOf, filesOf } = createAntigravityPlaces(home);
  for (const id of ["../../../secret", "one", `${first}/..`, ""]) await assert.rejects(fileOf(ant, id), /isn't valid/);
  [first, first, second, "../../../secret"].forEach((id) => history(ant, id));
  write(first, marked("m1"));
  assert.deepEqual((await filesOf(ant)).map(({ conversation }) => conversation), [first]);
});

test("the history is read from its end, with a limit, and may not exist", async (context) => {
  const { home, ant, history, write } = world(context);
  const { filesOf } = createAntigravityPlaces(home, 300);
  assert.deepEqual(await filesOf(ant), []);
  write(first, marked("m1"));
  write(second, marked("m2"));
  history(ant, first);
  for (let line = 0; line < 5; line += 1) history("/other");
  history(ant, second);
  assert.deepEqual((await filesOf(ant)).map(({ conversation }) => conversation), [second]);
});

const reading = async (context: TestContext, ...lines: readonly object[]) => {
  const { ant, write, conversations } = world(context);
  write(first, ...lines);
  return (await conversations.read(ant, first, null)).entries;
};
const textOf = (entry: Entry) => {
  if (entry.kind === "step") return entry.title;
  return "text" in entry ? entry.text : null;
};
const kindOfTurn = async (context: TestContext, ...lines: readonly object[]) => turnOf(await reading(context, marked("m1"), ...lines), "m1").kind;

test("the page gets the text that was typed, the answer and a title for each tool", async (context) => {
  const entries = await reading(context, typed("hello"), calls("read_file", "other_tool"), { type: "CHECKPOINT", status: "DONE", content: "x" }, answer({ status: "RUNNING" }), answer(), typed("/compact"));
  assert.deepEqual(entries.map((entry) => [entry.kind, textOf(entry), "isCommand" in entry]), [
    ["received", "hello", false], ["step", "Read notes.txt", false], ["step", "other_tool", false], ["reply", "made-up answer", false], ["ended", null, false], ["received", "/compact", true],
  ]);
  assert.equal(new Set(entries.map(({ id }) => id)).size, entries.length);
});

test("a tool with a name that every object has is titled with its own name", async (context) => {
  const entries = await reading(context, typed("hello"), calls("__proto__", "constructor"), answer());
  assert.deepEqual(entries.filter(({ kind }) => kind === "step").map(textOf), ["__proto__", "constructor"]);
});

test("a turn ends with an answer that calls no tool, a stop or an error", async (context) => {
  const failed = { type: "ERROR_MESSAGE", status: "DONE", error: "API error (attempt 1): Error 429" };
  const cases: readonly (readonly [string, readonly object[]])[] = [
    ["finished", [answer()]],
    ["open", [calls("run_command"), { type: "GENERIC", status: "DONE", content: "Command output:\nx" }]],
    ["open", [failed, failed]],
    ["finished", [failed, answer()]],
    ["stopped", [answer({ status: "ERROR", error: "context canceled by user" })]],
    ["stopped", [calls("run_command"), { type: "GENERIC", status: "CANCELED", content: "Step was canceled" }]],
    ["failed", [answer({ status: "ERROR", error: "made-up error" })]],
  ];
  for (const [kind, lines] of cases) assert.equal(await kindOfTurn(context, ...lines), kind);
});

test("the end of a command in the background begins another turn", async (context) => {
  const ended = { type: "SYSTEM_MESSAGE", status: "DONE", content: 'x\n[Message] sender=a/task-5 content=Task id "a/task-5" finished with result:\nDuration: 5s' };
  const told = await reading(context, marked("m1"), answer({ content: "one" }), ended, answer({ content: "two" }));
  assert.deepEqual(turnOf(told, "m1"), turnOf(told.slice(0, 3), "m1"));
  const other = await reading(context, marked("m1"), { ...ended, content: "The conversation was opened again." }, answer());
  assert.deepEqual(other.map(({ kind }) => kind), ["received", "reply", "ended"]);
});

const line = "─".repeat(40);
const boxWith = (text: string, ...below: readonly string[]) => ["  made-up answer", line, text, line, ...below].join("\n");

test("only the empty box, with known lines below it, can receive a message", () => {
  const running = "  ● [01:11:09] sleep 5 running";
  const empty = [boxWith("> ", "? for shortcuts   "), boxWith(">", "esc to cancel"), boxWith(">", `  ? for shortcuts${" ".repeat(40)}Gemini 4 Neon · high`), boxWith(">", running, line, "? for shortcuts"), boxWith(">")];
  const others = ["", boxWith(">", "? for shortcuts and more"), boxWith("> draft", "? for shortcuts"), boxWith(">\n  second line", "? for shortcuts"), boxWith(">", "  press esc again to rewind", "? for shortcuts"), `${line}\n> Gemini 4 Neon\n  Gemini 4 Carbon\nenter Select  esc Go Back`, "> Yes, I trust this folder\n  No, exit", ">"];
  assert.deepEqual([empty.map(hasEmptyBox), others.map(hasEmptyBox)], [empty.map(() => true), others.map(() => false)]);
});

test("a new conversation opens without an id, and an old one with the id that Antigravity made", () => {
  const agent = createAntigravity(["agy", "--mode", "auto"]);
  assert.deepEqual([agent.beginCommand("ours"), agent.resumeCommand(first)], [["agy", "--mode", "auto"], ["agy", "--mode", "auto", "--conversation", first]]);
  assert.deepEqual(createAntigravity(["agy"]).beginCommand("ours"), ["agy", "--print-timeout=0s"]);
});

test("the receipt of the command of the team is in the output of a tool", async (context) => {
  const receipt = "0123456789abcdef0123456789abcdef";
  const { ant, history, write, conversations } = world(context);
  history(ant, first);
  write(first, marked("m1"), { type: "GENERIC", status: "DONE", content: `Command output:\nguild-receipt-${receipt}\r\n` }, answer());
  assert.equal((await conversations.findReceipt?.(ant, receipt, 0))?.conversation, first);
});

test("a message has the end of the second that Antigravity wrote, so its conversation is newer than the terminal", async (context) => {
  const { ant, history, write, conversations } = world(context);
  history(ant, first);
  write(first, marked("m1"), answer({ created_at: "2026-01-01T00:00:06.250Z" }), answer({ created_at: undefined }));
  const [arrived, answered] = [Date.parse("2026-01-01T00:00:05.999Z"), Date.parse("2026-01-01T00:00:06.250Z")];
  assert.equal((await conversations.find(ant, "m1", 0))?.arrivedAtMilliseconds, arrived);
  const [read, page] = [await conversations.read(ant, first, null), await conversations.readPage(ant, first, null, "back")];
  assert.deepEqual([read, page].map(({ entries }) => entries.map(({ atMilliseconds }) => atMilliseconds)), [[arrived, answered, answered, answered, answered], [arrived, answered, answered, answered, answered]]);
});
