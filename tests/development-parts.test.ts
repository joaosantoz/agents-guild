import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { followChanges } from "../development/changes.ts";
import { followChild } from "../development/child.ts";
import { endLeftovers } from "./running.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

function follow(context: TestContext, onStop: string, longestStop = 10_000, more = "") {
  const ends: (() => Promise<void>)[] = [];
  context.after(() => Promise.all(ends.map((end) => end())));
  const folder = temporaryFolder(context);
  const file = join(folder, "child.mjs");
  const log = join(folder, "log");
  const pids = join(folder, "pids");
  writeFileSync(log, "");
  writeFileSync(pids, "");
  writeFileSync(file, `import { appendFileSync } from "node:fs"; const say = (text) => appendFileSync(${JSON.stringify(log)}, text + "\\n");
appendFileSync(${JSON.stringify(pids)}, process.pid + "\\n");
process.on("SIGTERM", () => { say("asked"); ${onStop} });
process.once("disconnect", () => process.exit(0));
process.once("message", (token) => { say("open " + token + " " + process.argv.slice(2).join()); process.send(4321); });
${more}`);
  const told: string[] = [];
  const renewed: string[] = [];
  const child = followChild({ file, configuration: "config.json", environment: { PATH: process.env["PATH"] }, token: "secret", onNewToken: (token) => void renewed.push(token), longestStop, tell: (text) => void told.push(text) });
  ends.push(async () => {
    const stopped = child.stop();
    await Promise.race([stopped, wait(2000, undefined, { ref: false })]);
    await endLeftovers(readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number), 0);
    await stopped;
  });
  return { child, file, told, renewed, lines: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

const slowly = `setTimeout(() => { say("ended"); process.exit(0); }, 300);`;

test("a restart waits for the server to stop, and the ones asked in the meantime make one more", async (context) => {
  const { child, told, lines } = follow(context, slowly);
  await child.restart();
  await until(() => child.port() === 4321);
  const first = child.restart();
  assert.equal(child.port(), null);
  void child.restart();
  void child.restart();
  await first;
  await until(() => child.port() === 4321);
  assert.deepEqual(lines(), ["open secret config.json", "asked", "ended", "open secret config.json"]);
  await child.stop();
  await child.restart();
  await wait(500);
  assert.equal(child.port(), null);
  assert.equal(lines().filter((line) => line.startsWith("open")).length, 2);
  assert.deepEqual(told, []);
});

test("a server that doesn't stop is ended after the limit", async (context) => {
  const { child, told, lines } = follow(context, "", 200);
  await child.restart();
  await until(() => child.port() === 4321);
  await child.restart();
  await until(() => child.port() === 4321);
  assert.deepEqual(lines(), ["open secret config.json", "asked", "open secret config.json"]);
  assert.match(told.join(), /didn't stop in 0.2 seconds.*not confirmed/);
});

test("a server that ends with an error is told, and the next change starts it", async (context) => {
  const { child, file, told } = follow(context, "process.exit(0);");
  const good = readFileSync(file, "utf8");
  writeFileSync(file, "process.exit(1);");
  await child.restart();
  await until(() => told.length === 1);
  assert.match(told[0] ?? "", /The server stopped/);
  assert.equal(child.port(), null);
  writeFileSync(file, good);
  await child.restart();
  await until(() => child.port() === 4321);
});

async function followedFolder(context: TestContext) {
  const root = temporaryFolder(context);
  ["server/core", "contract", "web"].forEach((folder) => mkdirSync(join(root, folder), { recursive: true }));
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  ["server/core/one.ts", "contract/two.ts", "package-lock.json"].forEach((path) => write(path, "first"));
  const calls: string[] = [];
  const changes = followChanges({ root, quietFor: 200, onCode: () => void calls.push("code"), onPackages: () => void calls.push("packages") });
  context.after(changes.stop);
  await wait(300);
  return { root, write, calls };
}

test("files changed together make one restart, also a new one and one that is replaced, and the same content makes none", async (context) => {
  const { root, write, calls } = await followedFolder(context);
  utimesSync(join(root, "server/core/one.ts"), new Date(), new Date());
  write("contract/two.ts", "first");
  write("web/page.ts", "new");
  await wait(600);
  assert.deepEqual(calls, []);
  write("server/core/one.ts", "second");
  await wait(50);
  write("server/core/new.sql", "new");
  write("contract/other", "second");
  renameSync(join(root, "contract/other"), join(root, "contract/two.ts"));
  await until(() => calls.length > 0);
  await wait(600);
  assert.deepEqual(calls, ["code"]);
});

test("a change of the packages is told once and ends the restarts", async (context) => {
  const { write, calls } = await followedFolder(context);
  write("server/core/one.ts", "second");
  write("package-lock.json", "second");
  await until(() => calls.length > 0);
  write("server/core/one.ts", "third");
  await wait(600);
  assert.deepEqual(calls, ["packages"]);
});

test("a token that the server changed goes to the next one, also when it was changed while the server stopped", async (context) => {
  const { child, renewed, lines } = follow(context, `process.send("later", () => process.exit(0));`, 10_000, `process.send("newer");`);
  await child.restart();
  await until(() => child.port() === 4321 && renewed.length === 1);
  await child.restart();
  await until(() => child.port() === 4321);
  assert.deepEqual([lines().filter((line) => line.startsWith("open")), renewed.slice(0, 2)], [["open secret config.json", "open later config.json"], ["newer", "later"]]);
});
