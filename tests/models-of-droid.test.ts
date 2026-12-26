import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDroidBot } from "../server/adapters/harnesses/droid/agent.ts";
import { answerIn, createDroidModels, createModelFiles, type ModelLimits } from "../server/adapters/harnesses/droid/models.ts";
import type { ChosenModel, ModelAndEffort } from "../server/core/ports/models.ts";
import { temporaryFolder } from "./team-folders.ts";
import { answerWithoutDescriptors } from "./without-descriptors.ts";

const opus: ChosenModel = { model: "opus", effort: "high" };
const custom: ChosenModel = { model: "custom:own", effort: "none" };
const list = [{ model: "opus", efforts: ["low", "high"], defaultEffort: "low" }, { model: "custom:own", efforts: ["none"], defaultEffort: "none" }];

// Answers as `droid acp` of 1.41.0 does. "behavior" is what goes wrong.
const program = (folder: string) => `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const folder = ${JSON.stringify(folder)};
const { behavior, answer } = JSON.parse(readFileSync(folder + "/behavior", "utf8"));
const log = (value) => appendFileSync(folder + "/log", JSON.stringify(value) + "\\n");
const sessions = folder + "/home/.factory/sessions/" + process.cwd().replaceAll("/", "-");
log({ words: process.argv.slice(2), folder: process.cwd() });
if (process.argv[2] === "exec") {
  mkdirSync(sessions, { recursive: true });
  writeFileSync(sessions + "/one.jsonl", "");
  if (behavior === "late") setInterval(() => {}, 1000);
  else process.stdout.write(answer);
} else {
  const efforts = { opus: ["low", "high"], "custom:own": ["none"] };
  const kept = () => JSON.parse(readFileSync(folder + "/kept", "utf8"));
  const keep = (pair) => writeFileSync(folder + "/kept", JSON.stringify(pair));
  const configOptions = () => [{ id: "model", currentValue: kept().model }, { id: "reasoning_effort", currentValue: kept().effort }];
  const refuse = (message) => ({ error: { code: -32602, message } });
  const models = { availableModels: Object.entries(efforts).map(([modelId, supported]) => ({ modelId, _meta: { factory: { supportedReasoningEfforts: supported, defaultReasoningEffort: supported[0] } } })) };
  const change = ({ configId, value }) => {
    if (configId === "model") {
      if (!efforts[value]) return refuse("Invalid model: " + value);
      keep({ model: value, effort: efforts[value][0] });
    } else {
      if (behavior === "ignores the effort") return { result: { configOptions: configOptions() } };
      if (!efforts[kept().model].includes(value)) return refuse("Invalid effort: " + value);
      keep({ ...kept(), effort: value });
    }
    return behavior === "dies" && configId === "model" ? process.exit(1) : { result: { configOptions: configOptions() } };
  };
  const answers = { initialize: () => ({ result: {} }), "session/new": () => (behavior === "no login" ? refuse("Please log in") : behavior === "no list" ? { result: { models: {} } } : { result: { models } }), "session/load": () => (behavior === "no conversation" ? refuse("Unknown session") : { result: { configOptions: configOptions() } }), "session/set_config_option": change };
  if (behavior === "stays open") {
    writeFileSync(folder + "/process", String(process.pid));
    setInterval(() => {}, 1000);
  }
  let rest = "";
  process.stdin.on("data", (part) => {
    const lines = (rest + part).split("\\n");
    rest = lines.pop();
    for (const line of lines) {
      const { id, method, params } = JSON.parse(line);
      log({ method, params });
      if (behavior === "late" && method !== "initialize") return;
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, method: "session/request_permission", params: {} }) + "\\nnot json\\n");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...answers[method](params) }) + "\\n");
    }
  });
  process.stdin.on("end", () => log({ closed: true }));
}
`;

function place(context: TestContext, behavior = "", answer = "") {
  const folder = temporaryFolder(context);
  const work = join(folder, "work");
  mkdirSync(work);
  mkdirSync(join(folder, "home", ".factory", "sessions", "-another"), { recursive: true });
  const command = join(folder, "droid");
  writeFileSync(command, program(folder), { mode: 0o700 });
  const behaves = (next: string, said = "") => writeFileSync(join(folder, "behavior"), JSON.stringify({ behavior: next, answer: said }));
  const keep = (pair: ModelAndEffort) => writeFileSync(join(folder, "kept"), JSON.stringify(pair));
  behaves(behavior, answer);
  keep(custom);
  const clock = { now: 0 };
  const models = (limits?: ModelLimits) => createDroidModels([command, "--auto", "low"], process.env, join(folder, "home"), () => clock.now, limits) ?? assert.fail();
  const log = () => (existsSync(join(folder, "log")) ? readFileSync(join(folder, "log"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  return { folder, work, clock, models, behaves, keep, log, kept: () => JSON.parse(readFileSync(join(folder, "kept"), "utf8")), sessions: () => readdirSync(join(folder, "home", ".factory", "sessions")), changeIn: (to: ChosenModel, limits?: ModelLimits) => models(limits).changeIn?.(work, "one", to) };
}

const short: ModelLimits = { list: 1500, question: 1500, change: 1500, goingBack: 1500 };

test("the list comes from the program with the efforts, is kept for 10 minutes, and two readings at once are one", async (context) => {
  const { models, clock, log, folder, sessions } = place(context);
  const droid = models();
  assert.equal(droid.options, null);
  assert.deepEqual(await Promise.all([droid.readOptions?.(), droid.readOptions?.()]), [{ kind: "read" }, { kind: "read" }]);
  assert.deepEqual(droid.options, list);
  const starts = () => log().filter(({ words }) => words).length;
  clock.now = 599_999;
  await droid.readOptions?.();
  assert.equal(starts(), 1);
  clock.now = 600_000;
  await droid.readOptions?.();
  assert.equal(starts(), 2);
  const { words, folder: ran } = log()[0];
  assert.deepEqual([words, ran === folder, existsSync(ran), sessions()], [["acp"], false, false, ["-another"]]);
});

test("a list that doesn't arrive says why, and the one of before stays", async (context) => {
  const { models, clock, behaves } = place(context);
  const droid = models(short);
  await droid.readOptions?.();
  clock.now = 600_000;
  for (const [behavior, words] of [["no list", null], ["late", "Droid ended, or didn't answer in 1.5 seconds."], ["no login", "Please log in"]] as const) {
    behaves(behavior);
    const answer = await droid.readOptions?.();
    assert.deepEqual(answer?.kind === "notRead" && answer.words, words);
    assert.deepEqual(droid.options, list);
  }
});

test("the model and then the effort change in the conversation, and the answer says what was there before", async (context) => {
  const { changeIn, kept, log, work } = place(context);
  assert.deepEqual(await changeIn(opus), { kind: "changed", from: custom });
  assert.deepEqual(kept(), opus);
  assert.deepEqual(log().filter(({ method }) => method).slice(1).map(({ params }) => params), [
    { sessionId: "one", cwd: work, mcpServers: [] },
    { sessionId: "one", configId: "model", value: "opus" },
    { sessionId: "one", configId: "reasoning_effort", value: "high" },
  ]);
  assert.deepEqual(log().at(-1), { closed: true });
  assert.deepEqual(await changeIn(opus), { kind: "changed", from: opus });
});

test("a model or an effort that Droid refuses, or doesn't take, leaves the conversation as it was", async (context) => {
  const { changeIn, kept, behaves } = place(context);
  assert.deepEqual(await changeIn({ model: "gone", effort: "low" }), { kind: "failed", reason: "agentError", words: "Invalid model: gone" });
  assert.deepEqual(kept(), custom);
  assert.deepEqual(await changeIn({ model: "opus", effort: "most" }), { kind: "failed", reason: "agentError", words: "Invalid effort: most" });
  assert.deepEqual(kept(), custom);
  behaves("ignores the effort");
  assert.deepEqual(await changeIn(opus), { kind: "failed", reason: "agentError", words: null });
  assert.deepEqual(kept(), custom);
  behaves("no conversation");
  assert.deepEqual(await changeIn(opus), { kind: "failed", reason: "agentError", words: "Unknown session" });
});

test("a Droid that dies or doesn't answer is a failure, and the model of before comes back", async (context) => {
  const { changeIn, kept, behaves, log } = place(context, "dies");
  assert.deepEqual(await changeIn(opus), { kind: "failed", reason: "noAnswer", words: null });
  // It died again while it went back, after it had changed the model.
  assert.deepEqual([kept(), log().filter(({ words }) => words).length], [custom, 2]);
  behaves("late");
  assert.deepEqual(await changeIn(opus, short), { kind: "failed", reason: "noAnswer", words: null });
  assert.equal(log().filter(({ words }) => words).length, 3);
});

test("the change returns only after the process ended, also when it stays open", async (context) => {
  const { changeIn, folder } = place(context, "stays open");
  assert.equal((await changeIn(opus))?.kind, "changed");
  assert.throws(() => process.kill(Number(readFileSync(join(folder, "process"), "utf8")), 0), { code: "ESRCH" });
});

const result = (changes: object = {}) => JSON.stringify({ type: "result", is_error: false, result: "ok", usage: { by_model: { opus: {} } }, ...changes });
const failed = (code: string) => answerIn(result({ is_error: true, error_code: code, result: "one\ntwo", usage: { by_model: {} } }), "opus", list);

const by = (...names: readonly string[]) => ({ usage: { by_model: Object.fromEntries(names.map((name) => [name, {}])) } });

test("only an answer that isn't of another model of the list accepts it", () => {
  assert.deepEqual(answerIn(result(), "opus", list), { kind: "accepted" });
  assert.deepEqual(answerIn(result(by("opus-2026")), "opus", list), { kind: "accepted" });
  assert.deepEqual(answerIn(result(by("custom:own")), "opus", list), { kind: "refused", words: null });
  assert.deepEqual(answerIn(result(by("opus")), "auto", list), { kind: "accepted" });
  assert.deepEqual(answerIn(result(by()), "opus", list), { kind: "refused", words: null });
  assert.deepEqual([failed("permission_denied"), failed("invalid_request")], [{ kind: "refused", words: "one two" }, { kind: "refused", words: "one two" }]);
  assert.deepEqual(failed("other"), { kind: "failed", reason: "agentError", words: "one two" });
  for (const output of ["", "text", "{}", '{"type":"result"}']) assert.deepEqual(answerIn(output, "opus", list), { kind: "failed", reason: "agentError", words: null });
});

test("the question can't write or run commands, and leaves no conversation", async (context) => {
  const { models, behaves, log, folder, sessions } = place(context, "", result());
  assert.deepEqual(await models().ask(opus), { kind: "accepted" });
  const { words, folder: ran } = log()[0];
  assert.deepEqual(words, ["exec", "--output-format", "json", "--only-tools", "Read", "--require-folder-trust", "--disable-builtin-skills", "--model", "opus", "ok"]);
  behaves("late");
  assert.deepEqual(await models(short).ask(opus), { kind: "failed", reason: "noAnswer", words: null });
  assert.deepEqual([ran === folder, existsSync(ran), sessions()], [false, false, ["-another"]]);
});

test("a new conversation begins with the model in a file of settings of the app, and an open one gets no option", (context) => {
  const folder = join(temporaryFolder(context), "models");
  const bot = createDroidBot(["droid"], createModelFiles(folder));
  const [option, file = ""] = bot.beginCommand("one", opus, "text").slice(-2);
  assert.equal(option, "--settings");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { sessionDefaultSettings: { model: "opus", reasoningEffort: "high" } });
  bot.beginCommand("two", opus);
  bot.beginCommand("three", custom);
  assert.equal(readdirSync(folder).length, 2);
  assert.deepEqual(bot.beginCommand("one", null, "text"), ["droid", "--append-system-prompt=text"]);
  assert.deepEqual(bot.resumeCommand("one", opus, "text"), ["droid", "--append-system-prompt=text", "--resume", "one"]);
});

test("with settings of its own in the configuration, the model can't be chosen", () => {
  for (const own of [["--settings", "/a"], ["--settings=/a"]]) assert.equal(createDroidModels(["droid", ...own], process.env, "/none"), null);
});

test("a Droid that doesn't exist, or a server without a free descriptor, is a failure", async (context) => {
  const droid = createDroidModels([join(temporaryFolder(context), "none")], process.env, "/none") ?? assert.fail();
  const answers = async (models: typeof droid) => [(await models.readOptions?.())?.kind, await models.changeIn?.("/", "one", opus), await models.ask(opus)];
  const expected = ["notRead", { kind: "failed", reason: "noAnswer", words: null }, { kind: "failed", reason: "agentError", words: null }];
  assert.deepEqual(await answers(droid), expected);
  assert.deepEqual(answerWithoutDescriptors('import { withProtocol } from "SERVER/adapters/harnesses/droid/protocol.ts";', 'answer = [await withProtocol({ program: "/bin/cat", folder: "/", environment: {}, timeLimit: 5000 }, async () => "used")];'), [null]);
});
