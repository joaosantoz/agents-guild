import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createAntigravityConversations } from "../server/adapters/antigravity/conversations.ts";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import type { Conversations } from "../server/core/ports/conversations.ts";
import { createOpenStep, type StepAnswerOf } from "../server/core/team/opened-step.ts";
import { stepRoute } from "../server/http/conversation.ts";
import { claude, claudeLine, devin, droid, droidLine, type Kind, type Line, time, world } from "./conversation-kinds.ts";
import { temporaryFolder } from "./team-folders.ts";

const at = Date.parse(time(5));
const uuid = (last: string) => `11111111-1111-4111-8111-11111111111${last}`;
const step = `${uuid("1")}/0`;
const call = "toolu_0123456789abcdef";
const use = (name: string, input: object, id = call) => ({ type: "tool_use", id, name, input });
const asked = (...content: readonly object[]) => claudeLine("assistant", { content, stop_reason: "tool_use" }, { uuid: uuid("1") });
const given = (content: unknown, more: object = {}, id = call) => claudeLine("user", { content: [{ type: "tool_result", tool_use_id: id, content, ...more }] }, { uuid: uuid("2"), timestamp: time(6) });

const missing = () => assert.fail();

function openerOf(folder: string, conversations: Conversations, foldersOfApp: readonly string[] = [], conversation = "one") {
  return createOpenStep({
    sessions: { bot: (id) => (id === 1 ? ({ folder, agent: "claude" } as never) : null), lastConversation: () => conversation },
    queue: { sentWith: missing, sentBy: missing, lastMessage: missing, answersOf: missing, quotesOf: missing, imagesOf: missing },
    questionAnswers: { wasSent: missing },
    programs: new Map([["claude", { conversations }]]),
    realPath: createFolders().realPath,
    foldersOfApp,
  });
}

function place(context: TestContext, lines: readonly Line[], kind: Kind = claude, foldersOfApp: (folder: string) => readonly string[] = () => []) {
  const { folder, write, conversations } = world(context, kind);
  write("one", lines);
  return { folder, write, open: openerOf(folder, conversations, foldersOfApp(folder)) };
}

const openIn = async (context: TestContext, lines: readonly Line[], kind?: Kind) => place(context, lines, kind).open(1, { id: step, atMilliseconds: at });
const opened = (answer: StepAnswerOf | string) => (typeof answer === "object" && answer.kind === "open" ? answer : assert.fail(JSON.stringify(answer)));

test("an opened command has its whole text and its result, for Claude Code and Droid", async (context) => {
  const command = "npm test\nnpm run build";
  const answer = { kind: "open", tool: "Bash", doing: "command", input: { text: command, characters: 22 }, state: "done", result: { text: "all\npassed", characters: 10, others: [] } };
  assert.deepEqual(await openIn(context, [asked(use("Bash", { command, description: "Run the tests" })), given("all\npassed")]), answer);
  const lines = [{ ...droidLine("assistant", [use("Execute", { command })]), id: uuid("1") }, droidLine("user", [{ type: "tool_result", tool_use_id: call, is_error: false, content: "all\npassed" }])];
  assert.deepEqual(await openIn(context, lines, droid), { ...answer, tool: "Execute" });
});

test("another tool shows its fields, and what isn't text only says its kind", async (context) => {
  const answer = opened(await openIn(context, [asked(use("mcp__shop__buy", { item: "a\nb", count: 2 })), given([{ type: "text", text: "one" }, { type: "image", source: { data: "abc" } }, { type: "text", text: "two" }])]));
  assert.deepEqual([answer.input.text, answer.result], ["item: a\nb\ncount: 2", { text: "one\ntwo", characters: 7, others: ["image"] }]);
  assert.equal(answer.input.characters, answer.input.text.length);
});

test("the state comes from the mark of the result and from the end of the turn, never from the words", async (context) => {
  const lines = asked(use("Bash", { command: "ls" }));
  const states = async (...after: readonly Line[]) => opened(await openIn(context, [lines, ...after])).state;
  assert.equal(await states(given("Error: failed")), "done");
  assert.equal(await states(given("fine", { is_error: true })), "failed");
  assert.equal(await states(), "running");
  assert.equal(await states(given("other", {}, "toolu_another_0123456")), "running");
  assert.equal(await states(claudeLine("user", { content: "next" }, { origin: { kind: "human" } }), given("late")), "noResult");
});

test("each step of one line has its own result", async (context) => {
  const other = "toolu_another_0123456";
  const { open } = place(context, [asked(use("Bash", { command: "a" }), use("Bash", { command: "b" }, other)), claudeLine("user", { content: [{ type: "tool_result", tool_use_id: other, content: "of b" }, { type: "tool_result", tool_use_id: call, content: "of a" }] })]);
  const results = await Promise.all([0, 1].map(async (index) => opened(await open(1, { id: `${uuid("1")}/${index}`, atMilliseconds: at })).result));
  assert.deepEqual(results.map((result) => typeof result === "object" && result?.text), ["of a", "of b"]);
});

test("a long text is cut and says its whole size, without colors or control characters, and HTML stays text", async (context) => {
  const html = "<img src=x onerror=alert(1)>";
  const answer = opened(await openIn(context, [asked(use("Bash", { command: `${html}${"a".repeat(30_000)}` })), given(`\u001b[31mred\u001b[0m\u0007\u202e\r\n${html}${"b".repeat(30_000)}`)]));
  assert.deepEqual([answer.input.text.length, answer.input.characters, answer.input.text.startsWith(html)], [20_000, 30_028, true]);
  const { result } = answer;
  assert.ok(typeof result === "object" && result);
  assert.ok(result.text.startsWith(`red\n${html}bbb`) && result.text.length <= 20_000 && result.characters > 30_000);
});

test("a line of 10 MB isn't read whole, and the step says that it is too large", async (context) => {
  const huge = "x".repeat(10 * 1024 * 1024);
  const answer = opened(await openIn(context, [asked(use("Bash", { command: "cat a" })), given(huge)]));
  assert.deepEqual([answer.input.text, answer.state, answer.result], ["cat a", "notKnown", "tooLarge"]);
  assert.equal(await openIn(context, [asked(use("Write", { file_path: "a.txt", content: huge })), given("ok")]), "tooLarge");
  const after = opened(await openIn(context, [claudeLine("user", { content: huge }), asked(use("Bash", { command: "ls" })), given("ok")]));
  assert.equal(after.state, "done");
});

const farLine = (index: number) => claudeLine("assistant", { content: [use("Bash", { command: `echo ${index} ${"y".repeat(2000)}` }, `toolu_number_${index}_000`)], stop_reason: "tool_use" }, { uuid: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`, timestamp: time(index) });

test("a step after many others is found by its time, and one far away isn't searched in the whole file", async (context) => {
  const { open } = place(context, [...Array.from({ length: 6000 }, (_, index) => farLine(index)), { ...farLine(6000), timestamp: time(0) }]);
  const answer = opened(await open(1, { id: "22222222-2222-4222-8222-000000003000/0", atMilliseconds: Date.parse(time(3000)) }));
  assert.ok(answer.input.text.startsWith("echo 3000 "));
  assert.equal(await open(1, { id: "22222222-2222-4222-8222-000000006000/0", atMilliseconds: Date.parse(time(0)) }), "stepNotFound");
});

test("a file that the app never opens stays closed, also by a link, a way back or a tool without a path", async (context) => {
  const secret = "KEY=hidden words";
  const { folder, write, open } = place(context, [], claude, (own) => [`${own}/data`]);
  writeFileSync(join(folder, ".env"), secret);
  writeFileSync(join(folder, "open.txt"), "open");
  symlinkSync(join(folder, ".env"), join(folder, "notes.txt"));
  mkdirSync(join(folder, "data"));
  const kindOf = async (name: string, input: object) => {
    write("one", [asked(use(name, { description: "Look", ...input })), given(secret)]);
    const answer = await open(1, { id: step, atMilliseconds: at });
    if (typeof answer === "object" && answer.kind === "closed") assert.ok(!JSON.stringify(answer).includes("hidden words"));
    return typeof answer === "object" ? answer.kind : answer;
  };
  for (const file_path of [".env", `${folder}/.env`, "notes.txt", "src/../.env", "data/team.db", "/elsewhere/.ssh/id", "gone/server.pem"]) {
    for (const name of ["Read", "Edit", "Write"]) assert.equal(await kindOf(name, { file_path }), "closed", `${name} ${file_path}`);
  }
  assert.equal(await kindOf("Grep", { pattern: "KEY", path: ".env" }), "closed");
  assert.equal(await kindOf("Read", { path: ".env" }), "closed");
  assert.equal(await kindOf("Read", { file_path: "open.txt" }), "open");
  assert.equal(await kindOf("Write", { file_path: "/elsewhere/new.txt" }), "open");
  assert.equal(await kindOf("Grep", { pattern: "KEY", path: folder }), "open");
});

const stepOfFile = (file: string) => ({ exists: async () => true, readStep: async () => ({ tool: "Grep", doing: "searching", input: { text: "", characters: 0 }, files: [file], state: "done", result: null }) }) as never;

test("the folder of a bot can be inside one with a dot", async () => {
  const folder = "/work/.bots/maple";
  const kindOf = async (file: string) => {
    const answer = await openerOf(folder, stepOfFile(file))(1, { id: step, atMilliseconds: at });
    return typeof answer === "object" && answer.kind;
  };
  assert.deepEqual([await kindOf(folder), await kindOf("src/a.ts"), await kindOf("/work/.bots/pebble/a.ts"), await kindOf("./src/../../maple/./a.ts"), await kindOf("src/../../a.ts"), await kindOf("/../work/open.txt")], ["open", "open", "closed", "open", "closed", "open"]);
});

test("an opened step gives its file apart, and a closed one or a search gives none", async (context) => {
  const { folder, write, open } = place(context, []);
  const fileOf = async (name: string, input: object) => {
    write("one", [asked(use(name, input)), given("x")]);
    const answer = await open(1, { id: step, atMilliseconds: at });
    return typeof answer === "object" ? [answer.kind, "file" in answer ? answer.file : null] : answer;
  };
  assert.deepEqual(await fileOf("Read", { file_path: `${folder}/src/a.ts` }), ["open", "src/a.ts"]);
  assert.deepEqual(await fileOf("Edit", { file_path: "src/a\nb.ts" }), ["open", "src/a b.ts"]);
  assert.deepEqual(await fileOf("Write", { file_path: "/elsewhere/a.ts" }), ["open", "/elsewhere/a.ts"]);
  assert.deepEqual(await fileOf("Grep", { pattern: "x", path: "src" }), ["open", null]);
  assert.deepEqual(await fileOf("Bash", { command: "cat a.ts" }), ["open", null]);
  assert.deepEqual(await fileOf("Read", { file_path: ".env" }), ["closed", null]);
  assert.deepEqual(await fileOf("Read", { file_path: `${"a/".repeat(600)}.env` }), ["closed", null]);
});

test("a path is looked at whole, and one that is too long stays closed", async (context) => {
  const { folder, write, open } = place(context, []);
  const read = async (file_path: string) => {
    write("one", [asked(use("Read", { file_path })), given("x")]);
    const answer = await open(1, { id: step, atMilliseconds: at });
    return typeof answer === "object" ? [answer.kind, "file" in answer ? answer.file : null] : answer;
  };
  const back = "a/../".repeat(250);
  assert.deepEqual(await read(`${back}.env`), ["closed", null]);
  assert.deepEqual(await read(`${folder}/${back}b.ts`), ["open", `${back}b.ts`]);
  assert.deepEqual(await read(`${"a/../".repeat(1000)}b.ts`), ["closed", null]);
});

test("a search shows its result only when every file in it can be opened", async (context) => {
  const { folder, write, open } = place(context, [], claude, (own) => [`${own}/data`]);
  writeFileSync(join(folder, ".env"), "KEY=x");
  symlinkSync(join(folder, ".env"), join(folder, "notes.txt"));
  mkdirSync(join(folder, "data"));
  const search = async (input: object, result: string, more: object = {}) => {
    write("one", [asked(use("Grep", { pattern: "KEY", ...input })), given(result, more)]);
    const answer = await open(1, { id: step, atMilliseconds: at });
    if (typeof answer === "object" && answer.kind === "closed") assert.deepEqual(answer, { kind: "closed", tool: "Grep", doing: "searching", state: "done" });
    return typeof answer === "object" ? answer.kind : answer;
  };
  const content = { output_mode: "content" };
  assert.equal(await search({ ...content, glob: ".env" }, "No matches found"), "closed");
  assert.equal(await search(content, "src/a.ts:1:KEY\n.env:3:KEY=x"), "closed");
  assert.equal(await search(content, "notes.txt:3:KEY=x"), "closed");
  assert.equal(await search(content, "data/list.txt:3:KEY=x"), "closed");
  assert.equal(await search({}, "Found 2 files\nsrc/a.ts\n.env"), "closed");
  assert.equal(await search(content, "KEY=x"), "closed");
  assert.equal(await search({ ...content, glob: "*.{ts,tsx}" }, "src/a.ts:1:KEY\nsrc/a.ts-2-more"), "open");
  assert.equal(await search({}, "Found 1 file\nsrc/a.ts"), "open");
  assert.equal(await search(content, "The pattern isn't right", { is_error: true }), "open");
});

test("a search of Droid is looked at by its own fields", async (context) => {
  const kindOf = async (input: object, content: string) => {
    const answer = await openIn(context, [{ ...droidLine("assistant", [use("Grep", { pattern: "KEY", output_mode: "content", ...input })]), id: uuid("1") }, droidLine("user", [{ type: "tool_result", tool_use_id: call, is_error: false, content }])], droid);
    return typeof answer === "object" ? answer.kind : answer;
  };
  assert.equal(await kindOf({}, "src/a.ts:KEY"), "open");
  assert.equal(await kindOf({}, "src/a.ts:KEY\n.env:KEY=x"), "closed");
  assert.equal(await kindOf({ glob_pattern: "**/.env" }, "No matches found"), "closed");
  assert.equal(await kindOf({ line_numbers: true, context: 1 }, "src/a.ts:2:KEY\nsrc/a.ts-3-b"), "open");
  for (const field of ["context", "context_before", "context_after"]) assert.equal(await kindOf({ [field]: 1 }, "src/a.ts:KEY"), "closed", field);
});

test("a path that can't be followed stays closed", async (context) => {
  const { folder, write, conversations } = world(context, claude);
  write("one", [asked(use("Read", { file_path: "a.txt" })), given("x")]);
  const open = createOpenStep({ sessions: { bot: () => ({ folder, agent: "claude" }) as never, lastConversation: () => "one" }, queue: {} as never, questionAnswers: {} as never, programs: new Map([["claude", { conversations }]]), realPath: () => Promise.reject(new Error("no")), foldersOfApp: [] });
  const answer = await open(1, { id: step, atMilliseconds: at });
  assert.equal(typeof answer === "object" && answer.kind, "closed");
});

test("a step of another bot, of another conversation, of another time or that isn't a step isn't found", async (context) => {
  const { folder, write, conversations } = world(context, claude);
  write("one", [asked(use("Bash", { command: "ls" }), { type: "text", text: "hello" }), given("ok")]);
  write("two", [claudeLine("user", { content: "hello" })]);
  const sought = { id: step, atMilliseconds: at };
  assert.equal(await openerOf(folder, conversations, [], "two")(1, sought), "stepNotFound");
  assert.equal(await openerOf(folder, conversations, [], "none")(1, sought), "stepNotFound");
  const open = openerOf(folder, conversations);
  assert.equal(await open(2, sought), "notFound");
  assert.equal(await open(1, { ...sought, atMilliseconds: at + 1 }), "stepNotFound");
  assert.equal(await open(1, { ...sought, id: `${uuid("1")}/1` }), "stepNotFound");
});

test("Antigravity shows what it asked and says that the result isn't known, and Devin can't be opened", async (context) => {
  const home = temporaryFolder(context);
  const path = join(home, "a.jsonl");
  writeFileSync(path, `${JSON.stringify({ step_index: 3, type: "PLANNER_RESPONSE", status: "DONE", created_at: time(5), tool_calls: [{ name: "read_file", args: { Path: "a.txt" } }, { name: "run_command", args: { CommandLine: "ls" } }] })}\n`);
  const conversations = { ...createAntigravityConversations(home, { ...createAntigravityPlaces(home), fileOf: async () => path }), exists: async () => true };
  const answer = opened(await openerOf(home, conversations)(1, { id: "3/2", atMilliseconds: at }));
  assert.deepEqual([answer.input.text, answer.state, answer.result], ["ls", "notKnown", null]);
  assert.equal(await place(context, [{ role: "user", content: "hello", metadata: { is_user_input: true } }], devin).open(1, { id: "1/0", atMilliseconds: at }), "notSupported");
});

test("the route asks for one step, and each refusal has its own answer", async () => {
  const seen: unknown[] = [];
  const answerOf = async (query: string, result: Awaited<ReturnType<Parameters<typeof stepRoute>[0]>> | Error = "stepNotFound", id = "1") => {
    const { answer } = stepRoute(async (...values) => {
      seen.push(values);
      if (result instanceof Error) throw result;
      return result;
    });
    return (await answer({ parameters: { id }, query: new URLSearchParams(query) } as never)).status;
  };
  assert.equal(await answerOf(`step=${step}&at=${at}`), 404);
  assert.deepEqual(seen, [[1, { id: step, atMilliseconds: at }]]);
  for (const query of ["", `step=${step}`, `at=${at}`, `step=a&at=${at}`, `step=${"a".repeat(300)}/0&at=${at}`, `step=${step}&at=-1`]) assert.equal(await answerOf(query), 400, query);
  assert.equal(seen.length, 1);
  const query = `step=${step}&at=${at}`;
  assert.deepEqual([await answerOf(query, "stepNotFound", "x"), await answerOf(query, "notSupported"), await answerOf(query, "tooLarge"), await answerOf(query, new Error("no")), await answerOf(query, { kind: "closed", tool: "Read", doing: "reading", state: "done" })], [404, 409, 413, 503, 200]);
});
