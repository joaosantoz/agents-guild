import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createAntigravityConversations } from "../server/adapters/antigravity/conversations.ts";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import type { Entry } from "../server/core/ports/conversations.ts";
import { withoutSecrets } from "../server/core/team/hidden-secrets.ts";
import { stepText } from "../server/core/team/step-text.ts";
import { claude, claudeLine, droid, droidLine, entriesOf } from "./conversation-kinds.ts";
import { temporaryFolder } from "./team-folders.ts";

type Call = readonly [name: unknown, input: unknown];

const folder = "/bots/maple";
const seen = (entries: readonly Entry[]) => entries.flatMap((entry) => (entry.kind === "step" ? [[stepText(entry, folder), entry.doing]] : []));

const inClaude = async (context: TestContext, ...calls: readonly Call[]) => seen(await entriesOf(context, claude, [claudeLine("assistant", { content: calls.map(([name, input]) => ({ type: "tool_use", id: "t", name, input })), stop_reason: "tool_use" })]));
const inDroid = async (context: TestContext, ...calls: readonly Call[]) => seen(await entriesOf(context, droid, [droidLine("assistant", calls.map(([name, input]) => ({ type: "tool_use", id: "t", name, input })))]));

async function inAntigravity(context: TestContext, ...calls: readonly Call[]) {
  const home = temporaryFolder(context);
  const id = "11111111-1111-4111-8111-111111111111";
  const path = `${home}/a.jsonl`;
  writeFileSync(path, `${JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-01-01T00:00:00Z", tool_calls: calls.map(([name, args]) => ({ name, args })) })}\n`);
  const places = { ...createAntigravityPlaces(home), fileOf: async () => path };
  return seen((await createAntigravityConversations(home, places).read(folder, id, null)).entries);
}

test("Claude Code: each tool says what it did, with its kind", async (context) => {
  assert.deepEqual(
    await inClaude(
      context,
      ["Bash", { command: "npm test -- cart" }],
      ["Bash", { command: "npm test", description: "Run the tests" }],
      ["Bash", { command: "/x/bin/guild message biscuit hello" }],
      ["Read", { file_path: `${folder}/src/cart/prices.ts` }],
      ["Read", { file_path: "/bots/maple-2/a.ts" }],
      ["Edit", { file_path: "src/a.ts", old_string: "a", new_string: "b" }],
      ["Write", { file_path: `${folder}/b.ts`, content: "secret content" }],
      ["NotebookEdit", { notebook_path: `${folder}/a.ipynb` }],
      ["Grep", { pattern: "free delivery", path: `${folder}/src` }],
      ["Glob", { pattern: "**/*.ts" }],
      ["Grep", { pattern: "x", path: folder }],
      ["LS", { path: `${folder}/src` }],
      ["WebFetch", { url: "https://example.com/a", prompt: "read" }],
      ["WebSearch", { query: "free delivery" }],
      ["Agent", { description: "Look for the prices", prompt: "a long prompt" }],
    ),
    [
      ["Ran npm test -- cart", "command"],
      ["Run the tests", "command"],
      ["Ran /x/bin/guild message biscuit hello", "message"],
      ["Read src/cart/prices.ts", "reading"],
      ["Read /bots/maple-2/a.ts", "reading"],
      ["Edited src/a.ts", "editing"],
      ["Wrote b.ts", "editing"],
      ["Edited a.ipynb", "editing"],
      [`Searched "free delivery" in src`, "searching"],
      [`Searched "**/*.ts"`, "searching"],
      [`Searched "x"`, "searching"],
      ["Listed src", "searching"],
      ["Opened https://example.com/a", "web"],
      [`Searched the web for "free delivery"`, "web"],
      ["Look for the prices", "tool"],
    ],
  );
});

test("Droid and Antigravity: each tool says what it did, and their own words come first", async (context) => {
  assert.deepEqual(
    await inDroid(context, ["Execute", { command: "npm test" }], ["Execute", { command: "npm test", summary: "Run the tests" }], ["Read", { file_path: `${folder}/a.ts` }], ["Edit", { file_path: `${folder}/a.ts` }], ["Create", { file_path: `${folder}/b.ts`, content: "x" }], ["Grep", { pattern: "x", path: "src" }], ["LS", { directory_path: "src" }], ["FetchUrl", { url: "https://example.com" }], ["WebSearch", { query: "x" }], ["Task", { description: "Look", prompt: "x" }]),
    [["Ran npm test", "command"], ["Run the tests", "command"], ["Read a.ts", "reading"], ["Edited a.ts", "editing"], ["Wrote b.ts", "editing"], [`Searched "x" in src`, "searching"], ["Listed src", "searching"], ["Opened https://example.com", "web"], [`Searched the web for "x"`, "web"], ["Look", "tool"]],
  );
  assert.deepEqual(
    await inAntigravity(context, ["run_command", { CommandLine: "npm test" }], ["run_command", { CommandLine: "npm test", toolSummary: "Run the tests" }], ["read_file", { Path: `${folder}/src/a.ts` }], ["write_file", { Path: `${folder}/b.ts` }], ["edit_file", { Path: `${folder}/b.ts` }]),
    [["Ran npm test", "command"], ["Run the tests", "command"], ["Read src/a.ts", "reading"], ["Wrote b.ts", "editing"], ["Edited b.ts", "editing"]],
  );
});

const incomplete = (command: string, file: string): readonly Call[] => [[command, {}], [command, null], [command, { command: 7, description: "" }], [command, { command: "  \n" }], [file, { file_path: ["a"], Path: 1 }], [7, {}]];

test("an unknown tool, a missing field and one of another type show only the name of the tool", async (context) => {
  const strange: readonly Call[] = [["mcp__shop__buy", { command: "x", file_path: "/a" }], ["constructor", { command: "x" }]];
  const names = (calls: readonly Call[]) => calls.map(([name]) => (typeof name === "string" ? name : ""));
  for (const [read, command, file] of [[inClaude, "Bash", "Read"], [inDroid, "Execute", "Read"], [inAntigravity, "run_command", "read_file"]] as const) {
    const calls = [...strange, ...incomplete(command, file)];
    assert.deepEqual((await read(context, ...calls)).map(([text]) => text), names(calls), command);
  }
});

test("a command of many lines, with control characters, HTML or 10 MB is one short line", async (context) => {
  const huge = `echo ${"a".repeat(10 * 1024 * 1024)}`;
  const [lines, html, long, words] = await inClaude(context, ["Bash", { command: "\n cd src\n\tnpm test\u0007\u001b[31m \u202ered" }], ["Bash", { command: "echo '<img src=x onerror=alert(1)>'" }], ["Bash", { command: huge }], ["Bash", { command: "ls", description: "Look\nat  it" }]);
  assert.deepEqual([lines?.[0], html?.[0], words?.[0]], ["Ran cd src npm test [31m red", "Ran echo '<img src=x onerror=alert(1)>'", "Look at it"]);
  assert.ok((long?.[0]?.length ?? 0) <= 600);
});

// Written in parts, so no scanner takes them for a real key.
const made = (start: string, length = 24) => start + "a1".repeat(length / 2);

test("the value of a secret is hidden in the line, and what comes around it stays", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["GITHUB_TOKEN=abc npm test", "GITHUB_TOKEN=••• npm test"],
    [`export DB_PASSWORD="a b" && run`, "export DB_PASSWORD=••• && run"],
    ["PASSWD='a b' x", "PASSWD=••• x"],
    ["PASSWORD=ab,cd run", "PASSWORD=••• run"],
    ["PASSWORD=ab]c)d}e run", "PASSWORD=••• run"],
    [`PASSWORD=ab'cd'ef"g"h run`, "PASSWORD=••• run"],
    [String.raw`PASSWORD=ab\ cd run`, "PASSWORD=••• run"],
    ["PASSWORD='ab'cd,e run", "PASSWORD=••• run"],
    [`curl -d "token=abc" -H "x: y"`, `curl -d "token=•••" -H "x: y"`],
    ["login --password abc --user maple", "login --password ••• --user maple"],
    ["login --api-key=abc x", "login --api-key=••• x"],
    [`curl -d '{"api_key": "a\\"b", "n": 1}'`, `curl -d '{"api_key": •••, "n": 1}'`],
    [String.raw`curl -d "{\"apikey\":\"abc\",\"n\":1}"`, String.raw`curl -d "{\"apikey\":•••,\"n\":1}"`],
    ["https://example.com/?access_token=abc&page=2", "https://example.com/?access_token=•••&page=2"],
    [`curl -H "Authorization: Basic abc" https://example.com`, `curl -H "Authorization: •••" https://example.com`],
    ["use Bearer abc.def now", "use Bearer ••• now"],
    ["git clone https://maple:abc@example.com/a.git", "git clone https://maple:•••@example.com/a.git"],
    [`echo ${made("sk-")} b`, "echo ••• b"],
    [`echo ${made("ghp_")}`, "echo •••"],
    [`echo ${made("github_pat_")}`, "echo •••"],
    [`echo ${made("xoxb-")}`, "echo •••"],
    [`echo ${made("AKIA", 16)}`, "echo •••"],
  ];
  for (const [line, expected] of cases) assert.equal(withoutSecrets(line), expected);
  for (const line of ["Count the tokens of a turn", "git log --token", "cat secret.txt", "pip install sk-learn", "npm run task-with-a-long-name", "ssh maple@example.com:22", "Read src/password.ts"]) assert.equal(withoutSecrets(line), line);
  assert.equal(stepText({ title: "Call with token=abc" }, folder), "Call with token=•••");
});

test("a line made to be slow is searched at once", () => {
  const began = performance.now();
  for (const part of ["--token", "token ", "//a:", "-", "authorization:", `"password":"\\`, "bearer ", "token=", "token=a'", "token=\\a", `token="a"b`]) withoutSecrets(part.repeat(4000).slice(0, 4000));
  assert.ok(performance.now() - began < 1000);
});
