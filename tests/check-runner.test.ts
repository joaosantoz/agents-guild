import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckProcess } from "../server/core/ports/checks.ts";
import { lowerPriorityTo } from "../server/adapters/checks/priority.ts";
import { createCheckRunner, environmentOf } from "../server/adapters/checks/runner.ts";
import { isAlive } from "./processes.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";
import { answerWithoutDescriptors } from "./without-descriptors.ts";

const environmentIn = (home: string) => ({ HOME: home, PATH: process.env["PATH"], LANG: "C" });
const numberIn = (path: string) => (existsSync(path) ? Number(readFileSync(path, "utf8")) : 0);

function world(context: TestContext, options: { readonly limitMilliseconds?: number; readonly environment?: NodeJS.ProcessEnv } = {}) {
  const home = temporaryFolder(context);
  const folder = join(home, "work");
  mkdirSync(folder);
  const runner = createCheckRunner({ environment: { ...environmentIn(home), ...options.environment }, limitMilliseconds: options.limitMilliseconds ?? 10_000, graceMilliseconds: 300 });
  const file = (name: string) => join(folder, name);
  const run = (command: string, save: (process: CheckProcess) => void = () => undefined) => {
    const running = runner.run({ command, folder, folderIdentity: runner.identityOf(folder) ?? "" }, save);
    context.after(async () => {
      running.stop();
      await running.ended.catch(() => undefined);
    });
    return running;
  };
  return { home, folder, file, runner, run, numberOf: async (name: string) => {
    await until(() => numberIn(file(name)) > 0);
    return numberIn(file(name));
  } };
}

test("a command that ends with 0 passes, and any other end doesn't", async (context) => {
  const { run } = world(context);
  assert.deepEqual(await run("echo one && echo two >&2").ended, { end: { kind: "passed" }, output: "one\ntwo\n", left: 0 });
  assert.deepEqual(await run("echo no; exit 3").ended, { end: { kind: "failed", exitCode: 3 }, output: "no\n", left: 0 });
  assert.deepEqual((await run("kill -9 $$").ended).end, { kind: "signal", signal: 9 });
  assert.deepEqual((await run("a-program-that-does-not-exist").ended).end, { kind: "notFound" });
  assert.deepEqual((await run("-e").ended).end, { kind: "notFound" });
});

test("the command begins only after its process is saved, and not at all if that fails", async (context) => {
  const { run, file, runner } = world(context);
  const seen: boolean[] = [];
  const saved: CheckProcess[] = [];
  const { ended } = run("echo $$ > began", (process) => {
    saved.push(process);
    const end = performance.now() + 300;
    while (performance.now() < end);
    seen.push(runner.isAlive(process), existsSync(file("began")));
  });
  assert.equal((await ended).end.kind, "passed");
  assert.deepEqual(seen, [true, false]);
  const [program = assert.fail("nothing was saved")] = saved;
  assert.deepEqual([saved.length, numberIn(file("began")), runner.isAlive(program)], [1, program.number, false]);
  const refused = run("echo 1 > never", () => {
    throw new Error("the database is full");
  });
  await assert.rejects(refused.ended, /the database is full/);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(existsSync(file("never")), false);
});

test("the command gets only the variables of the list, no input and no terminal", async (context) => {
  const { run, home, runner } = world(context, { environment: { GUILD_TOKEN: "x", HC_SESSION: "x", CLAUDE_CODE: "x", NODE_OPTIONS: "", SSH_AUTH_SOCK: "x" } });
  const { output } = await run("env; test -t 0 || echo no terminal; cat; pwd").ended;
  const names = output.split("\n").flatMap((line) => /^([A-Z_]+)=/.exec(line)?.[1] ?? []);
  assert.deepEqual(names.filter((name) => !["PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"].includes(name)).toSorted(), ["HOME", "LANG", "PATH"]);
  assert.ok(output.includes(`HOME=${home}\n`) && output.includes("no terminal\n"));
  assert.equal(runner.path, process.env["PATH"]);
  assert.deepEqual(environmentOf({ LC_ALL: "C", LC_x: "1", TOKEN: "1", USER: "a" }), { LC_ALL: "C", USER: "a" });
});

test("only the end of a long output is kept, and the command isn't held by it", async (context) => {
  const { run } = world(context);
  const { end, output } = await run(`"${process.execPath}" -e 'process.stdout.write("a".repeat(5_000_000) + "z")'`).ended;
  assert.deepEqual([end.kind, output.length, output.endsWith("az")], ["passed", 16 * 1024, true]);
});

test("a command and an output with a separator of lines of Unicode are whole", async (context) => {
  const { run } = world(context);
  const separator = String.fromCodePoint(0x2028);
  assert.deepEqual(await run(`printf 'a${separator}b\\342\\200\\251c'`).ended, { end: { kind: "passed" }, output: `a${separator}b${String.fromCodePoint(0x2029)}c`, left: 0 });
});

test("a Check runs with priority 10, or with the lower one that the server already has", (context) => {
  const { home, folder } = world(context);
  const runner = new URL("../server/adapters/checks/runner.ts", import.meta.url).href;
  const script = `import { getPriority } from "node:os";
    import { createCheckRunner } from ${JSON.stringify(runner)};
    const runner = createCheckRunner({ environment: ${JSON.stringify(environmentIn(home))} });
    const folder = ${JSON.stringify(folder)};
    const result = await runner.run({ command: ${JSON.stringify(`"${process.execPath}" -p 'require("node:os").getPriority()'`)}, folder, folderIdentity: runner.identityOf(folder) }, () => undefined).ended;
    console.log(JSON.stringify({ server: getPriority(), result }));`;
  for (const added of [0, 11, 15]) {
    const { stdout, stderr } = spawnSync("nice", ["-n", String(added), process.execPath, "--input-type=module", "-e", script], { encoding: "utf8", timeout: 15_000 });
    const { server, result } = JSON.parse(stdout || assert.fail(stderr)) as { readonly server: number; readonly result: unknown };
    assert.deepEqual(result, { end: { kind: "passed" }, output: `${Math.max(10, server)}\n`, left: 0 }, `added ${added}`);
  }
});

const failing = (code: string) => () => {
  throw Object.assign(new Error(code), { info: { code } });
};

test("only a refusal to change the priority is passed over", () => {
  for (const code of ["EACCES", "EPERM"]) assert.doesNotThrow(() => lowerPriorityTo(10, failing(code)));
  assert.throws(() => lowerPriorityTo(10, failing("ESRCH")), /ESRCH/);
});

test("if the keeper is killed, the server ends the command and never says that it passed", async (context) => {
  const { run, numberOf } = world(context);
  const { ended } = run("sleep 60 & echo $! > child; kill -9 $PPID; wait");
  const child = await numberOf("child");
  assert.deepEqual(await ended, { end: { kind: "cut" }, output: "", left: 0 });
  await until(() => !isAlive(child));
});

test("at the limit the whole group ends, also what ignores the first signal", async (context) => {
  const { run, numberOf } = world(context, { limitMilliseconds: 800 });
  const { ended } = run("trap '' TERM; sleep 60 & echo $! > child; (sleep 60 & echo $! > grandchild; wait) & wait");
  const [child, grandchild] = [await numberOf("child"), await numberOf("grandchild")];
  assert.ok(isAlive(child) && isAlive(grandchild));
  assert.deepEqual(await ended, { end: { kind: "timeLimit" }, output: "", left: 0 });
  await until(() => !isAlive(child) && !isAlive(grandchild));
});

test("what a command leaves running ends with it, and the result is the one of the command", async (context) => {
  const { run, numberOf } = world(context);
  const { ended } = run("sleep 60 & echo $! > child; exit 0");
  const child = await numberOf("child");
  assert.deepEqual((await ended).end, { kind: "passed" });
  await until(() => !isAlive(child));
});

const ownGroup = `"${process.execPath}" -e 'const { pid } = require("node:child_process").spawn("sleep", ["60"], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync("child", String(pid)); setInterval(() => 0, 1000)'`;

test("a descendant in a group of its own ends too, while its parent is there", async (context) => {
  const { run, numberOf } = world(context);
  const running = run(ownGroup);
  const child = await numberOf("child");
  running.stop();
  assert.deepEqual(await running.ended, { end: { kind: "cut" }, output: "", left: 0 });
  await until(() => !isAlive(child));
});

test("nothing runs in a folder that was changed for another one, or for a link", async (context) => {
  const { folder, home, runner } = world(context);
  const folderIdentity = runner.identityOf(folder) ?? assert.fail();
  const endNow = async () => (await runner.run({ command: "echo 1 > began", folder, folderIdentity }, () => assert.fail("it began")).ended).end.kind;
  renameSync(folder, join(home, "moved"));
  assert.equal(await endNow(), "folderChanged");
  symlinkSync(join(home, "moved"), folder);
  assert.equal(await endNow(), "folderChanged");
  renameSync(folder, join(home, "link"));
  mkdirSync(folder);
  assert.equal(await endNow(), "folderChanged");
  assert.equal(existsSync(join(folder, "began")), false);
});

for (const isStoppedBefore of [false, true]) {
  test(`a server that dies${isStoppedBefore ? " after it was frozen" : ""} leaves nothing of its Check running`, async (context) => {
    const { home, folder, numberOf } = world(context);
    const server = spawn(process.execPath, [fileURLToPath(new URL("check-server.ts", import.meta.url)), folder], { env: environmentIn(home), stdio: "ignore" });
    context.after(() => void server.kill("SIGKILL"));
    const [shell, child] = [await numberOf("shell"), await numberOf("child")];
    if (isStoppedBefore) {
      server.kill("SIGSTOP");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.ok(isAlive(shell) && isAlive(child));
    }
    server.kill("SIGKILL");
    await until(() => !isAlive(shell) && !isAlive(child));
  });
}

test("without a free descriptor the Check doesn't start, and the server goes on", () => {
  const body = 'answer = await runner.run({ command: "true", folder: "/", folderIdentity: runner.identityOf("/") }, () => undefined).ended;';
  const imports = 'import { createCheckRunner } from "SERVER/adapters/checks/runner.ts"; const runner = createCheckRunner({ environment: { PATH: "/usr/bin:/bin" } });';
  assert.deepEqual(answerWithoutDescriptors(imports, body), { end: { kind: "notStarted" }, output: "", left: 0 });
});
