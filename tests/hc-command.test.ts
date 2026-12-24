import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { HcError, runHc } from "../server/adapters/hc/command.ts";
import { isAlive } from "./running.ts";
import { privateSession, realHc, until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

function programOf(context: TestContext, script: string) {
  const folder = temporaryFolder(context);
  const command = join(folder, "hc");
  writeFileSync(command, `#!/bin/sh\ncd '${folder}'\n${script}\n`);
  chmodSync(command, 0o700);
  return { folder, run: (timeout = 5000, signal?: AbortSignal) => runHc({ command, environment: { PATH: process.env["PATH"] } }, ["one", "two words"], timeout, signal) };
}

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
  const [command, other] = ["command", "other"].map((name) => Number(readFileSync(join(folder, name), "utf8")));
  await until(() => !isAlive(command ?? 0));
  assert.ok(isAlive(other ?? 0));
  process.kill(other ?? assert.fail());
});

test("an aborted command ends", async (context) => {
  const { folder, run } = programOf(context, "echo $$ > command; exec sleep 5");
  const stop = new AbortController();
  const running = fails(run(5000, stop.signal), "unknown");
  await until(() => existsSync(join(folder, "command")) && readFileSync(join(folder, "command"), "utf8") !== "");
  stop.abort();
  await running;
  await until(() => !isAlive(Number(readFileSync(join(folder, "command"), "utf8"))));
});

test("a command has a group of its own", async (context) => {
  const { run } = programOf(context, "ps -o pgid= -p $$");
  const own = Number(execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }));
  const group = await run();
  assert.ok(Number.isInteger(group) && group !== own);
});

const hc = realHc();

test("real hc: the service that the first command starts goes on after it", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const opened = await runHc(session.options, ["run", "--bg", "--json", "--no-parent", "--", "/bin/cat"], 10_000);
  const { address } = opened as { readonly address: string };
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(JSON.parse(session.run("get", "--json", address)).state, "live");
});
