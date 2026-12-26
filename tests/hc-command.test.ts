import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { HcError, runHc } from "../server/adapters/hc/command.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { endProcess, isAlive, processIn } from "./processes.ts";
import { commandsOf, fakeSession, privateSession, realHc, until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";
import { answerWithoutDescriptors } from "./without-descriptors.ts";

function programOf(context: TestContext, script: string) {
  const folder = temporaryFolder(context);
  const command = join(folder, "hc");
  writeFileSync(command, `#!/bin/sh\ncd '${folder}'\n${script}\n`);
  chmodSync(command, 0o700);
  return { folder, run: (timeout = 5000, signal?: AbortSignal) => runHc({ command, environment: { PATH: process.env["PATH"] } }, ["one", "two words"], timeout, signal) };
}

const handles = () => process.getActiveResourcesInfo().filter((name) => name === "PipeWrap").length;

const fails = (running: Promise<unknown>, kind: string) => assert.rejects(running, (error) => error instanceof HcError && error.kind === kind);

test("the answer is the whole output, with the arguments as they are and an empty input", async (context) => {
  const { run } = programOf(context, `cat; printf '["%s","%s"]' "$1" "$2"`);
  assert.deepEqual(await run(), ["one", "two words"]);
  assert.equal(await programOf(context, "echo text").run(), null);
});

test("a character cut between two parts of the output stays whole, and so does what comes after the program ends", async (context) => {
  const { run } = programOf(context, `printf '"a\\303'; sleep 0.2; printf '\\251'; (sleep 0.3; printf ' end"') & exit 0`);
  assert.equal(await run(), "a\u00e9 end");
});

test("the error says what happened to the command", async (context) => {
  await fails(runHc({ command: "/nothing/hc", environment: {} }, [], 5000), "not_started");
  await fails(programOf(context, `echo '{"error":{"kind":"not_found"}}' >&2; exit 3`).run(), "not_found");
  await fails(programOf(context, `echo '"output"'; echo broken >&2; exit 1`).run(), "unknown");
  await fails(programOf(context, "kill -TERM $$").run(), "unknown");
  await fails(programOf(context, "kill -KILL $$").run(), "unknown");
  await fails(programOf(context, "head -c 67108865 /dev/zero").run(), "unknown");
  await fails(programOf(context, "head -c 67108865 /dev/zero >&2").run(), "unknown");
});

test("the limit of time ends only the command, also when a program that it started keeps the output open", async (context) => {
  const { folder, run } = programOf(context, "echo $$ > command; sleep 3 & echo $! > other; wait");
  const began = performance.now();
  await fails(run(500), "timeout");
  assert.ok(performance.now() - began < 2500);
  const [command, other] = ["command", "other"].map((name) => processIn(readFileSync(join(folder, name), "utf8")));
  await until(() => !isAlive(command ?? 0));
  assert.ok(isAlive(other ?? 0));
  endProcess(other);
});

test("a command that ended well has its answer, also when a program that it started keeps the output open until the limit", async (context) => {
  const { folder, run } = programOf(context, "echo '[1]'; sleep 3 & echo $! > other; exit 0");
  assert.deepEqual(await run(500), [1]);
  endProcess(processIn(readFileSync(join(folder, "other"), "utf8")));
});

test("without a free descriptor the command doesn't start, and the server goes on", () => {
  const body = 'answer = await runHc({ command: "/bin/echo", environment: {} }, [], 100).catch((error) => error.kind);';
  assert.equal(answerWithoutDescriptors('import { runHc } from "SERVER/adapters/hc/command.ts";', body), "not_started");
});

test("whoever starts hc without a free descriptor and listens to nothing doesn't stop the server", () => {
  const body = 'startHc({ command: "/bin/echo", environment: {} }, [], "ignore").output.resume().on("end", () => (answer = "empty"));';
  assert.equal(answerWithoutDescriptors('import { startHc } from "SERVER/adapters/hc/command.ts";', body), "empty");
});

test("without a free descriptor hc events ends, is tried again after the usual pause, and the server goes on", () => {
  const body = `const waits = [];
    const terminals = { ...createTerminals({ command: "/bin/echo", environment: {} }), machines: () => new Promise(() => undefined) };
    const live = followAgents({ terminals, agents: [], heldBecause: () => null, onCreated: () => undefined, onChange: () => undefined, after: (milliseconds, run) => {
      waits.push(milliseconds);
      if (waits.length < 4) setImmediate(run);
      return () => undefined;
    } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    answer = [waits, live.connection()];
    live.stop();`;
  assert.deepEqual(answerWithoutDescriptors('import { createTerminals } from "SERVER/adapters/hc/terminals.ts"; import { followAgents } from "SERVER/core/agents/live.ts";', body), [[1000, 2000, 5000, 10_000], "reconnecting"]);
});

test("without a free descriptor the list is refused, and the server goes on", () => {
  const body = 'answer = await createTerminals({ command: "/bin/echo", environment: {} }).list().catch((error) => error.kind);';
  assert.equal(answerWithoutDescriptors('import { createTerminals } from "SERVER/adapters/hc/terminals.ts";', body), "unavailable");
});

test("an aborted command ends", async (context) => {
  const { folder, run } = programOf(context, "sleep 3 & echo $! > other; echo $$ > command; exec sleep 5");
  const stop = new AbortController();
  const running = fails(run(5000, stop.signal), "unknown");
  await until(() => existsSync(join(folder, "command")) && readFileSync(join(folder, "command"), "utf8") !== "");
  const before = handles();
  stop.abort();
  await running;
  await until(() => handles() <= before - 2, () => `: ${handles()} of ${before}`);
  endProcess(processIn(readFileSync(join(folder, "other"), "utf8")));
  await until(() => !isAlive(Number(readFileSync(join(folder, "command"), "utf8"))));
});

test("a command has a group of its own", async (context) => {
  const { run } = programOf(context, "ps -o pgid= -p $$");
  const own = Number(execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }));
  const group = await run();
  assert.ok(Number.isInteger(group) && group !== own);
});

test("the end of the readings ends the question to a terminal that doesn't answer", async (context) => {
  const session = fakeSession(context);
  writeFileSync(join(session.folder, "hold-get"), "hold\n");
  const terminals = createTerminals(session.options);
  const answer = terminals.answers({ machine: null, terminal: "t1" }, 60_000);
  await until(() => commandsOf(session).length === 1);
  terminals.stopReading();
  assert.equal(await answer, false);
  await until(() => commandsOf(session).length === 0);
});

const hc = realHc();

test("real hc: the service that the first command starts goes on after it", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const opened = await runHc(session.options, ["run", "--bg", "--json", "--no-parent", "--", "/bin/cat"], 10_000);
  const { address } = opened as { readonly address: string };
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(JSON.parse(session.run("get", "--json", address)).state, "live");
});
