import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createAntigravity } from "../server/adapters/antigravity/agent.ts";
import { answerIn, createAntigravityModels, optionsIn, pairIn } from "../server/adapters/antigravity/models.ts";
import { temporaryFolder } from "./team-folders.ts";

const choice = { model: "gemini-4-hydrogen", effort: "low" };
const list = "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\ngemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-3.1-pro-high\tGemini 3.1 Pro (High)\n";
const failed = (error: string) => answerIn(JSON.stringify({ conversation_id: "", status: "ERROR", response: "", error }));
const service = (code: number) => failed(`agent executor error: generating and executing: Error ${code}, Message: made-up error, Status: INVALID_ARGUMENT, Details: []`);

function program(context: TestContext, script: string) {
  const folder = temporaryFolder(context);
  const command = join(folder, "agy");
  writeFileSync(command, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${folder}/calls\n${script}\n`, { mode: 0o700 });
  return { folder, command, calls: () => readFileSync(join(folder, "calls"), "utf8").trim().split("\n") };
}

const optionsNow = ({ options }: ReturnType<typeof createAntigravityModels>) => options;

test("the choice goes after the command of the configuration, and no second word is added when there is one", () => {
  const agent = createAntigravity(["agy"]);
  assert.deepEqual(agent.beginCommand("one", choice), ["agy", "--model", "gemini-4-hydrogen", "--effort", "low"]);
  assert.deepEqual(agent.beginCommand("one", null), ["agy", "--print-timeout=0s"]);
  assert.deepEqual(agent.resumeCommand("one", choice), ["agy", "--conversation", "one", "--model", "gemini-4-hydrogen", "--effort", "low"]);
  assert.deepEqual(createAntigravity(["agy", "--model", "other"]).beginCommand("one", choice), ["agy", "--model", "other", "--model", "gemini-4-hydrogen", "--effort", "low"]);
});

test("the effort is the end of the name, and a name without a known one has none", () => {
  assert.deepEqual(pairIn("gemini-4-hydrogen-low"), choice);
  assert.deepEqual(pairIn("gemini-4-neon-xhigh"), { model: "gemini-4-neon", effort: "xhigh" });
  assert.deepEqual(pairIn("gemini-3.1-flash-lite"), { model: "gemini-3.1-flash-lite", effort: null });
  assert.deepEqual([undefined, "", 5, "x".repeat(201)].map(pairIn), [null, null, null, null]);
});

test("the list has each model once with its efforts in order, and nothing that can't be chosen", () => {
  assert.deepEqual(optionsIn(list), [{ model: "gemini-4-neon", efforts: ["low", "high", "xhigh"], defaultEffort: null }, { model: "gemini-3.1-pro", efforts: ["high"], defaultEffort: null }]);
  assert.deepEqual(optionsIn("Please log in\nmade-up\tNo effort\n--settings-high\tAn option\n"), []);
});

test("a refusal differs from a failure that may pass", () => {
  assert.deepEqual(answerIn('{"status":"SUCCESS"}'), { kind: "accepted" });
  assert.equal(failed('invalid model selection (--model "made-up" --effort ""): model made-up is not recognized').kind, "refused");
  for (const code of [400, 403, 404]) assert.equal(service(code).kind, "refused");
  assert.deepEqual([429, 500].map(service).map((answer) => answer.kind === "failed" && answer.reason), ["limitReached", "agentError"]);
  for (const output of ["", "text", "{}", '{"status":"NEW"}']) assert.deepEqual(answerIn(output), { kind: "failed", reason: "agentError", words: null });
});

test("the program is asked for its list only when it is needed, and once", async (context) => {
  const { command, calls } = program(context, `printf '${list}'`);
  const models = createAntigravityModels([command, "--mode", "auto"], process.env);
  assert.equal(optionsNow(models), null);
  await Promise.all([models.readOptions?.(), models.readOptions?.()]);
  assert.deepEqual(await models.readOptions?.(), { kind: "read" });
  assert.equal(optionsNow(models)?.length, 2);
  assert.deepEqual(calls(), ["--mode auto models"]);
});

test("a list that fails says why and is asked again the next time", async (context) => {
  const { folder, command, calls } = program(context, `[ -f "$(dirname "$0")/works" ] && printf '${list}' || echo 'Please log in'`);
  const models = createAntigravityModels([command], process.env);
  assert.deepEqual([await models.readOptions?.(), models.options], [{ kind: "notRead", words: "Please log in" }, null]);
  writeFileSync(join(folder, "works"), "");
  assert.deepEqual(await models.readOptions?.(), { kind: "read" });
  assert.equal(calls().length, 2);
});

test("a program that doesn't answer in time, or doesn't exist, is a failure", async (context) => {
  const { command } = program(context, "exec sleep 20");
  const slow = createAntigravityModels([command], process.env, { answer: 200, list: 200 });
  assert.deepEqual(await slow.readOptions?.(), { kind: "notRead", words: "It didn't answer in 0.2 seconds." });
  assert.deepEqual(await slow.ask(choice), { kind: "failed", reason: "noAnswer", words: null });
  const none = createAntigravityModels([`${command}-none`], process.env);
  assert.deepEqual([await none.readOptions?.(), await none.ask(choice)], [{ kind: "notRead", words: null }, { kind: "failed", reason: "agentError", words: null }]);
});

test("the question goes with the chosen model and effort", async (context) => {
  const { command, calls } = program(context, `echo '{"status":"SUCCESS"}'`);
  assert.deepEqual(await createAntigravityModels([command], process.env).ask(choice), { kind: "accepted" });
  assert.deepEqual(calls(), ["--output-format json --model gemini-4-hydrogen --effort low -p Answer ok."]);
});
