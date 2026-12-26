import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { answerIn, claudeModels, createClaudeModels } from "../server/adapters/claude/models.ts";
import { temporaryFolder } from "./team-folders.ts";
import { answerWithoutDescriptors } from "./without-descriptors.ts";

const opus = "claude-opus-5-6";
const result = (changes: object = {}) => JSON.stringify({ type: "result", is_error: false, api_error_status: null, result: "ok", modelUsage: { [opus]: {} }, ...changes });

const ofStatus = (status: number | null) => answerIn(result({ is_error: true, api_error_status: status, result: `one\n\u001b two${"x".repeat(300)}` }), opus);

test("the choice goes after the command of the configuration, and nothing is added without one", () => {
  const agent = createClaude(["claude", "--model", "small"]);
  const choice = { model: opus, effort: "high" };
  assert.deepEqual(agent.beginCommand("one", choice), ["claude", "--model", "small", "--session-id", "one", "--model", opus, "--effort", "high"]);
  assert.deepEqual(agent.resumeCommand("one", choice), ["claude", "--model", "small", "--resume", "one", "--model", opus, "--effort", "high"]);
  assert.deepEqual(agent.resumeCommand("one", null), ["claude", "--model", "small", "--resume", "one"]);
});

test("the list has only full names, each with its efforts", () => {
  for (const { model, efforts, defaultEffort } of claudeModels) {
    assert.match(model, /^claude-[a-z]+-\d-\d$/);
    assert.ok(defaultEffort !== null && efforts.includes(defaultEffort));
  }
});

test("only an answer of the same model accepts it", () => {
  assert.deepEqual(answerIn(result(), opus), { kind: "accepted" });
  assert.deepEqual(answerIn(result({ modelUsage: { "claude-opus-5-5": {} } }), opus), { kind: "refused", words: null });
  assert.deepEqual(answerIn(result({ modelUsage: { [opus]: {}, "claude-opus-5-5": {} } }), opus), { kind: "refused", words: null });
});

test("a refusal of the service differs from a failure that may pass", () => {
  for (const status of [400, 403, 404]) assert.equal(ofStatus(status).kind, "refused");
  assert.deepEqual([429, 529, 401, null].map(ofStatus).map((answer) => answer.kind === "failed" && answer.reason), ["limitReached", "agentError", "agentError", "agentError"]);
  const refused = ofStatus(404);
  assert.ok(refused.kind === "refused" && refused.words?.startsWith("one two") && refused.words.length === 200);
  for (const output of ["", "text", "{}", "[]", '{"type":"result"}']) assert.equal(answerIn(output, opus).kind, "failed");
});

test("the question runs in an empty folder that goes away, with one low effort and no tools", async (context) => {
  const folder = temporaryFolder(context);
  const command = join(folder, "claude");
  writeFileSync(command, `#!/bin/sh\npwd > ${folder}/place\nls -A | wc -l > ${folder}/files\nprintf '%s\\n' "$@" > ${folder}/options\necho '${result()}'\n`, { mode: 0o700 });
  assert.deepEqual(await createClaudeModels([command], process.env).ask({ model: opus, effort: "max" }), { kind: "accepted" });
  const read = (name: string) => readFileSync(join(folder, name), "utf8").trim();
  assert.equal(read("files"), "0");
  assert.ok(!existsSync(read("place")));
  assert.deepEqual(read("options").split("\n"), ["-p", "--output-format", "json", "--no-session-persistence", "--safe-mode", "--tools", "", "--system-prompt", "Answer ok.", "--model", opus, "--effort", "low", "ok"]);
});

test("a question without an answer ends at its limit, and a command that doesn't exist is a failure", async (context) => {
  const folder = temporaryFolder(context);
  const command = join(folder, "claude");
  writeFileSync(command, "#!/bin/sh\nexec sleep 20\n", { mode: 0o700 });
  assert.deepEqual(await createClaudeModels([command], process.env, 200).ask({ model: opus, effort: "low" }), { kind: "failed", reason: "noAnswer", words: null });
  assert.deepEqual(await createClaudeModels([join(folder, "none")], process.env).ask({ model: opus, effort: "low" }), { kind: "failed", reason: "agentError", words: null });
});

test("without a free descriptor the question is a failure, and the server goes on", () => {
  const body = `answer = await createClaudeModels(["/bin/echo"], {}).ask({ model: "${opus}", effort: "low" });`;
  assert.deepEqual(answerWithoutDescriptors('import { createClaudeModels } from "SERVER/adapters/claude/models.ts";', body), { kind: "failed", reason: "agentError", words: null });
});
