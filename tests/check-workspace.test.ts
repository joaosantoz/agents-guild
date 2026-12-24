import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/check-workspace", import.meta.url));
const names = ["system", "node", "sqlite", "glibc", "compiler", "herdr", "agents", "start"] as const;
type Name = (typeof names)[number];

const unameAnswering = (system: string, processor: string) => `if [ "$1" = -s ]; then echo ${system}; else echo ${processor}; fi`;
const nodeAnswering = (version: string, sqlite = "exit 0") => `if [ "$1" = --version ]; then echo ${version}; else ${sqlite}; fi`;
const good: Readonly<Record<string, string>> = {
  uname: unameAnswering("Linux", "x86_64"),
  node: nodeAnswering("v24.24.0"),
  getconf: "echo glibc 2.28",
  gcc: "exit 0",
  make: "exit 0",
  python3: "exit 0",
  hc: "echo hc 0.1.23",
  droid: "exit 0",
  devin: "exit 0",
};
const hangs = "exec sleep 30";
const real = (name: string) => {
  const found = spawnSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
  assert.ok(found, name);
  return found;
};

type Machine = { readonly programs?: Readonly<Record<string, string | null>>; readonly personalize?: boolean; readonly seconds?: number; readonly links?: Readonly<Record<string, string>> };

const run = (context: TestContext, { programs = {}, personalize = true, seconds = 10, links = {} }: Machine = {}) => {
  const root = mkdtempSync(join(tmpdir(), "check-workspace-test-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const [bin, home, temporary] = ["bin", "home", "temporary"].map((name) => join(root, name)) as [string, string, string];
  [bin, home, temporary].forEach((folder) => mkdirSync(folder));
  ["cat", "mktemp", "rm", "sleep"].forEach((name) => symlinkSync(real(name), join(bin, name)));
  Object.entries(links).forEach(([name, target]) => symlinkSync(target, join(bin, name)));
  Object.entries({ ...good, ...programs })
    .filter(([name, body]) => body !== null && !(name in links))
    .forEach(([name, body]) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    });
  if (personalize) writeFileSync(join(home, "personalize"), "");
  // With a pipe, each run would also wait for the guard of the last program.
  const [output, errors] = ["output", "errors"].map((name) => join(root, name)) as [string, string];
  const { status } = spawnSync("/bin/sh", [script], {
    stdio: ["ignore", openSync(output, "w"), openSync(errors, "w")],
    timeout: 15_000,
    env: { PATH: bin, HOME: home, TMPDIR: temporary, CHECK_WORKSPACE_SECONDS: String(seconds) },
  });
  return { status, stdout: readFileSync(output, "utf8"), stderr: readFileSync(errors, "utf8"), left: readdirSync(temporary) };
};

const linesWith = (failed: readonly Name[]) => names.map((name) => `${name}: ${failed.includes(name) ? "failed" : "passed"}\n`).join("");
const expect = (context: TestContext, machine: Machine, failed: readonly Name[]) => {
  const code = failed.some((name) => name !== "compiler" && name !== "start") ? 1 : 0;
  assert.deepEqual(run(context, machine), { status: code, stdout: linesWith(failed), stderr: "", left: [] });
};

test("a workspace with everything passes every check and leaves nothing behind", (context) => expect(context, {}, []));

const cases: readonly (readonly [string, Machine, readonly Name[]])[] = [
  ["Linux on aarch64", { programs: { uname: unameAnswering("Linux", "aarch64") } }, []],
  ["Linux on arm64", { programs: { uname: unameAnswering("Linux", "arm64") } }, []],
  ["another system", { programs: { uname: unameAnswering("Darwin", "arm64") } }, ["system"]],
  ["another processor", { programs: { uname: unameAnswering("Linux", "riscv64") } }, ["system"]],
  ["a newer Node", { programs: { node: nodeAnswering("v26.0.0") } }, []],
  ["an older minor of Node", { programs: { node: nodeAnswering("v24.23.9") } }, ["node"]],
  ["an older major of Node", { programs: { node: nodeAnswering("v22.99.0") } }, ["node"]],
  ["a Node version that isn't a number", { programs: { node: nodeAnswering("unknown") } }, ["node"]],
  ["a second owner of the database", { programs: { node: nodeAnswering("v24.24.0", "exit 1") } }, ["sqlite"]],
  ["no Node", { programs: { node: null } }, ["node", "sqlite"]],
  ["a newer glibc", { programs: { getconf: "echo glibc 3.0" } }, []],
  ["an older glibc", { programs: { getconf: "echo glibc 2.27" } }, ["glibc"]],
  ["no glibc", { programs: { getconf: "exit 1" } }, ["glibc"]],
  ["no gcc", { programs: { gcc: null } }, ["compiler"]],
  ["no make", { programs: { make: null } }, ["compiler"]],
  ["no python3", { programs: { python3: null } }, ["compiler"]],
  ["another version of hc", { programs: { hc: "echo hc 0.1.24" } }, ["herdr"]],
  ["an hc that fails after answering", { programs: { hc: "echo hc 0.1.23; exit 1" } }, ["herdr"]],
  ["no hc", { programs: { hc: null } }, ["herdr"]],
  ["no droid", { programs: { droid: null } }, ["agents"]],
  ["no devin", { programs: { devin: null } }, ["agents"]],
  ["no personalize", { personalize: false }, ["start"]],
];
cases.forEach(([title, machine, failed]) => test(title, (context) => expect(context, machine, failed)));

test("a program that hangs counts as failed", (context) => expect(context, { seconds: 1, programs: { hc: hangs } }, ["herdr"]));

test("a child left by a program that hangs doesn't keep the script waiting", (context) => expect(context, { seconds: 1, programs: { hc: "sleep 5; echo hc 0.1.23" } }, ["herdr"]));

test("a check of sqlite that hangs counts as failed", (context) => expect(context, { seconds: 1, programs: { node: nodeAnswering("v24.24.0", hangs) } }, ["sqlite"]));

test("what a program prints is never shown", (context) => expect(context, { programs: { hc: "echo /home/someone; echo someone >&2; exit 1" } }, ["herdr"]));

test("the real node:sqlite refuses a second owner", (context) => expect(context, { links: { node: process.execPath } }, []));
