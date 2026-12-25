import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { endGroup } from "./ending.ts";

const isAlive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("a test that reaches its limit ends the command and what it started, and the next file runs", async (context) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-ending-")));
  context.after(() => rmSync(folder, { recursive: true }));
  const pids = join(folder, "pids");
  const at = (name: string) => join(folder, name);
  // Neither of the two ends by itself or when it is asked to, and the second one keeps the pipes of the first.
  const stuck = `process.on("SIGTERM", () => {}); require("node:fs").appendFileSync(${JSON.stringify(pids)}, process.pid + "\\n"); setTimeout(() => {}, 30_000);`;
  writeFileSync(at("command.cjs"), `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(stuck)}], { stdio: "inherit" }); ${stuck}`);
  writeFileSync(at("first.test.ts"), `import { spawn } from "node:child_process";
import test from "node:test";
import { endGroup } from ${JSON.stringify(fileURLToPath(new URL("ending.ts", import.meta.url)))};
test("hangs", { timeout: 1500 }, async (context) => {
  const child = spawn(process.execPath, [${JSON.stringify(at("command.cjs"))}], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  context.after(() => endGroup(child));
  await new Promise((resolve) => child.on("close", resolve));
});
`);
  writeFileSync(at("second.test.ts"), `import test from "node:test";\ntest("maple", () => {});\n`);
  const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
  const run = spawn(process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=tap", at("first.test.ts"), at("second.test.ts")], { cwd: folder, env: environment, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  context.after(() => endGroup(run));
  let output = "";
  [run.stdout, run.stderr].forEach((stream) => stream.on("data", (data) => void (output += data)));
  const began = Date.now();
  await new Promise((resolve) => run.on("close", resolve));
  assert.match(output, /not ok 1 - hangs[^]*ok 2 - maple/);
  assert.ok(Date.now() - began < 15_000, "it waited for the command to end by itself");
  assert.ok(existsSync(pids));
  const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
  assert.deepEqual([started.length, started.filter(isAlive)], [2, []]);
});

test("a command whose end is never told doesn't keep the file open", async () => {
  // The program waits for a "close" that never comes, with the command still held.
  const program = `import { spawn } from "node:child_process";
import { endGroup } from ${JSON.stringify(fileURLToPath(new URL("ending.ts", import.meta.url)))};
const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
const { emit } = child;
child.emit = (name, ...rest) => (name === "close" ? false : emit.call(child, name, ...rest));
await endGroup(child);
console.log("let go");
`;
  const run = spawn(process.execPath, ["--input-type=module", "-e", program], { detached: true, stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 });
  let output = "";
  run.stdout.on("data", (data) => void (output += data));
  const code = await new Promise((resolve) => run.on("close", resolve));
  assert.deepEqual([output, code], ["let go\n", 0]);
});

test("a command that already ended has nothing to end, also when its end wasn't told", async () => {
  const child = spawn(process.execPath, ["-e", ""], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((resolve) => child.on("close", resolve));
  await endGroup(child);
  const untold = Object.assign(new EventEmitter(), { pid: child.pid, stdout: null, stderr: null, exitCode: null, signalCode: null, unref: () => {} });
  await endGroup(untold as unknown as ChildProcess);
});
