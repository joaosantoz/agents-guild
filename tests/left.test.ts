import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hasPrivateHc, isSessionFolder } from "./left.ts";
import { isAlive } from "./running.ts";
import { realHc, until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

const skip = realHc() === null && "hc isn't installed";
const signals = ["SIGKILL", "SIGTERM", "SIGINT"] as const;
const list = (columns: string) => execFileSync("ps", ["-A", "-ww", "-o", columns], { encoding: "utf8" }).split("\n");

async function leave(ending: string) {
  const { NODE_TEST_CONTEXT: _context, ...environment } = process.env;
  const child = spawn(process.execPath, [fileURLToPath(new URL("fakes/left-session.ts", import.meta.url)), ending], { env: environment, stdio: ["ignore", "pipe", "ignore"] });
  let output = "";
  child.stdout.on("data", (data) => void (output += data));
  const exited = once(child, "exit");
  await until(() => /\{"folders".*\}/.test(output));
  const { folders, pids } = JSON.parse(/\{"folders".*\}/.exec(output)?.[0] ?? assert.fail(output)) as { folders: string[]; pids: number[] };
  const isLeft = () => pids.some(isAlive) || folders.some(hasPrivateHc) || list("args=").some((line) => folders.some((folder) => line.includes(folder)));
  return { child, exited, folders, pids, isLeft, output: () => output };
}

function withDescendants(pid: number): readonly number[] {
  const rows = list("pid=,ppid=").map((line) => line.trim().split(/\s+/).map(Number));
  return [pid, ...rows.filter(([, parent]) => parent === pid).flatMap(([child = 0]) => withDescendants(child))];
}

// A process of the list can end by itself before its turn.
function killListed(pid: number) {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      throw error;
    }
  }
}

for (const signal of signals) {
  test(`real hc: tests stopped with ${signal} leave no process`, { skip }, async () => {
    const { child, exited, folders, pids, isLeft } = await leave("never ends");
    assert.ok(pids.length === 3 && pids.every(isAlive) && folders.some(hasPrivateHc));
    child.kill(signal);
    await exited;
    await until(() => !isLeft());
  });
}

test("real hc: tests stopped together with every process under them leave no process", { skip }, async () => {
  const { child, exited, isLeft } = await leave("never ends");
  withDescendants(child.pid ?? assert.fail("the tests didn't start")).forEach(killListed);
  await exited;
  await until(() => !isLeft());
});

test("real hc: a private hc that starts again after its cleanup is ended, and its test is named", { skip }, async () => {
  const { exited, isLeft, output } = await leave("starts again");
  const [code] = await exited;
  assert.equal(code, 1);
  assert.match(output(), /These tests left a session open:\s+a session that is left/);
  assert.equal(isLeft(), false);
});

for (const ending of ["never opens", "ignores the stop"]) {
  test(`a server that ${ending} is ended with its test`, async () => {
    const { exited, isLeft, output } = await leave(ending);
    const [code] = await exited;
    assert.equal(code, 1);
    assert.match(output(), /waited too long/);
    await until(() => !isLeft());
  });
}

for (const [program, words] of [["team-server.ts", []], ["command-server.ts", ["terminals", ""]]] as const) {
  test(`${program} ends when its tests are stopped, also while it starts`, async (context) => {
    const folder = temporaryFolder(context);
    const start = `require("node:child_process").spawn(process.execPath, process.argv.slice(1), { stdio: ["pipe", "ignore", "ignore"] }); setInterval(() => 0, 1000)`;
    const parent = spawn(process.execPath, ["-e", start, "--", fileURLToPath(new URL(program, import.meta.url)), `${folder}/team`, ...words], { stdio: "ignore" });
    const isRunning = () => list("args=").some((line) => line.includes(`${program} ${folder}/team`) && !line.includes("node:child_process"));
    await until(isRunning);
    parent.kill("SIGKILL");
    await until(() => !isRunning());
  });
}

test("only a folder that the tests made in the temporary folder is a session", (context) => {
  const folder = realpathSync(mkdtempSync("/tmp/agents-guild-"));
  context.after(() => rmSync(folder, { recursive: true }));
  assert.equal(isSessionFolder(folder), true);
  const others = ["", "/", "/tmp", realpathSync("/tmp"), process.env.HOME ?? "", `${folder}/`, `${folder}/..`, `${folder}/home`, `${folder}x`, "/tmp/agents-guild-", "/var/agents-guild-abc123"];
  assert.deepEqual(others.filter(isSessionFolder), []);
});
