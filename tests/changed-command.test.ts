import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { suite, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutMaintenance } from "./repositories.ts";
import { endGroup } from "./ending.ts";
import { realHc } from "./sessions.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const passes = `import test from "node:test";\nimport { value } from "../server/value.ts";\ntest("maple", () => void value);\n`;
const rules = ["imports", "schema", "terminal-colors", "command-name"];
const rule = (name: string) => `import test from "node:test";\ntest("the rule of ${name}", () => {});\n`;
const real = `test("real hc: biscuit", { skip: process.env.AGENTS_GUILD_WITHOUT_REAL ? "left out" : false }, () => { throw new Error("it ran"); });\n`;

// The real tools take most of the time of a run, so only one test uses them. These end at once, and their names show in the whole output.
const quick = { types: "true types-of-the-server && true types-of-the-page", lint: "true lint", build: "true build" };

function repository(context: TestContext, tools: Partial<typeof quick> = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-changed-")));
  const started: ChildProcess[] = [];
  // A test that reaches its limit still waits for its command, and that would keep this file open and stop the ones after it.
  context.after(async () => {
    await Promise.all(started.map(endGroup));
    rmSync(folder, { recursive: true });
  });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const git = (...words: readonly string[]) => execFileSync("git", [...withoutMaintenance, "-c", "user.name=maple", "-c", "user.email=maple@example.com", "-c", "commit.gpgsign=false", ...words], { cwd: folder, stdio: "ignore" });
  ["scripts/changed.ts", "scripts/changed", "web/tsconfig.json", ".oxlintrc.json", "vite.config.ts"].forEach((path) => cpSync(join(root, path), join(folder, path), { recursive: true }));
  const settings = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const types = JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8"));
  // The types of the packages take most of the time of tsc, and no failure here is in them.
  write("tsconfig.json", JSON.stringify({ ...types, compilerOptions: { ...types.compilerOptions, skipLibCheck: true } }));
  write("package.json", JSON.stringify({ ...settings, scripts: { ...settings.scripts, ...tools } }));
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  write(".gitignore", "node_modules\ndist\n.local\n");
  write("web/index.html", "<title>Page</title>\n");
  write("web/page.ts", "export const page = 1;\n");
  write("server/value.ts", "export const value = 1;\n");
  write("tests/value.test.ts", passes);
  rules.forEach((name) => write(`tests/${name}.test.ts`, rule(name)));
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message=first");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const run = (...files: readonly string[]) => stoppedAt(".local/never", ...files);
  const stoppedAt = (text: string, ...files: readonly string[]) =>
    new Promise<{ code: number | null; answer: string }>((resolve) => {
      const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
      const child = spawn(process.execPath, [join(folder, "scripts/changed.ts"), ...files], { cwd: folder, env: environment, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      started.push(child);
      let answer = "";
      [child.stdout, child.stderr].forEach((stream) => stream.on("data", (data) => void (answer += data)));
      const look = setInterval(() => {
        if (!existsSync(join(folder, text))) return;
        clearInterval(look);
        child.kill("SIGTERM");
      }, 20);
      look.unref();
      child.on("close", (code) => {
        clearInterval(look);
        resolve({ code, answer });
      });
    });
  const remove = (path: string) => rmSync(join(folder, path));
  const exists = (path: string) => existsSync(join(folder, path));
  return { write, remove, run, stoppedAt, exists, whole: () => readFileSync(join(folder, ".local/changed.txt"), "utf8") };
}

suite("npm run changed", { concurrency: 3, timeout: 60_000 }, () => {
  test("a change that isn't committed runs its tests, leaves the real ones out and answers in a few lines", async (context) => {
    const { write, run, whole } = repository(context, quick);
    write("server/value.ts", "export const value = 2;\n");
    write("tests/new.test.ts", `${passes}${real}test("later", { skip: true }, () => {});\n`);
    const { code, answer } = await run();
    assert.equal(answer, "passed: types, lint, build, tests\n5 tests passed, 0 failed, 1 skipped, in 5 files. 1 real test left out.\nWhole output: .local/changed.txt\n");
    assert.equal(code, 0);
    ["$ true types-of-the-server --pretty false", "$ true types-of-the-page --pretty false", "$ true lint --format=unix", "$ true build", "maple"].forEach((text) => assert.ok(whole().includes(text), text));
  });

  test("a failure in the types of each side and in the lint appear in one run of the real tools, each with its place", async (context) => {
    const { write, run, whole } = repository(context);
    write("server/value.ts", `export const value: number = "one";\n`);
    write("web/page.ts", `export const page: number = "one";\n`);
    write("server/other.ts", "export var other = 1;\n");
    const { code, answer } = await run();
    const expected = [/^failed: types, lint$/m, /^types: server\/value\.ts\(1,14\): error/m, /^types: web\/page\.ts\(1,14\): error/m, /^lint: server\/other\.ts:1:8: /m, /^4 tests passed, 0 failed/m];
    expected.forEach((line) => assert.match(answer, line));
    // Only the place of each failure, and not the end of what the tool wrote.
    assert.doesNotMatch(answer, /^\d+ problems?/m);
    ["$ tsc", "$ vue-tsc", "$ oxlint", "$ vite build"].forEach((text) => assert.ok(whole().includes(text), text));
    assert.equal(code, 2);
  });

  test("a failure in a test appears with its place, beside the one of another part", async (context) => {
    const { write, run } = repository(context, { ...quick, lint: "false" });
    write("server/value.ts", "export const value = 2;\n");
    write("tests/value.test.ts", `import assert from "node:assert/strict";\n${passes}test("group", async (context) => {\n  await context.test("inside", () => {\n    assert.equal(value, 3);\n  });\n});\n`);
    write("tests/broken.test.ts", `throw new Error("it doesn't load");\n`);
    write("tests/empty.test.ts", "export const nothing = 1;\n");
    const { code, answer } = await run();
    const expected = [/^failed: lint, tests$/m, /^lint: ended with the code 1$/m, /^tests: tests\/value\.test\.ts:7 inside$/m, /^tests: tests\/broken\.test\.ts$/m, /it doesn't load/, /^tests: tests\/empty\.test\.ts has no test$/m, /^4 tests passed, 2 failed/m];
    expected.forEach((line) => assert.match(answer, line));
    assert.doesNotMatch(answer, /subtest failed/);
    assert.equal(code, 1);
  });

  test("a run without any test fails", async (context) => {
    const { code, answer } = await repository(context, quick).run();
    assert.match(answer, /^failed: tests\n3 tests passed[^]*No test was chosen/);
    assert.equal(code, 1);
  });

  for (const changed of ["page-tests/team.ts", "docs/guide.md"]) {
    test(`a change only in ${changed} passes with only the rules and says why`, async (context) => {
      const { write, run } = repository(context, quick);
      write(changed, changed.endsWith(".ts") ? "export const changed = 1;\n" : "changed\n");
      const passed = await run();
      assert.match(passed.answer, /^passed: types, lint, build, tests\n3 tests passed[^\n]+\nNo test of tests\/ was chosen for this change\. The tests of page-tests\/ run on GitHub/);
      assert.equal(passed.code, 0);
    });
  }

  test("with a change only in documents, a failure in the types still fails the command", async (context) => {
    const { write, run } = repository(context, { ...quick, types: "false" });
    write("docs/guide.md", "changed\n");
    const { code, answer } = await run();
    assert.match(answer, /^failed: types\n3 tests passed[^\n]+\nNo test of tests/);
    assert.equal(code, 1);
  });

  test("a run whose only tests are real fails", async (context) => {
    const { write, run } = repository(context, quick);
    write("tests/value.test.ts", `import test from "node:test";\n${real}`);
    const { code, answer } = await run();
    assert.match(answer, /^failed: tests\n3 tests passed[^]*nothing of the change was tested/);
    assert.equal(code, 1);
  });

  for (const [moment, file, tools] of [["before the tests", ".local/changed.txt", { ...quick, build: "sleep 30" }], ["during a test", "started", quick]] as const) {
    test(`a run that is stopped ${moment} fails, says it and ends its test`, async (context) => {
      const { write, stoppedAt, exists } = repository(context, tools);
      write("tests/value.test.ts", `import { writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("slow", async () => {\n  writeFileSync("started", "");\n  await new Promise((resolve) => setTimeout(resolve, 4000));\n  writeFileSync("ended", "");\n});\n`);
      const from = performance.now();
      const { code, answer } = await stoppedAt(file);
      assert.ok(performance.now() - from < 15_000, "it waited for the build");
      assert.match(answer, /^failed: [^]*^tests: Stopped before the end$/m);
      assert.equal(code, 1);
      await new Promise((resolve) => setTimeout(resolve, 4500));
      assert.equal(exists("ended"), false);
    });
  }

  test("the files that are named take the place of the choice, and a name that isn't a test file runs nothing", async (context) => {
    const { write, run } = repository(context, quick);
    write("tests/other.test.ts", `throw new Error("not named");\n`);
    const named = await run("tests/value.test.ts");
    assert.match(named.answer, /^passed: [^\n]+\n4 tests passed, 0 failed, 0 skipped, in 4 files\./);
    const ofRule = await run("tests/schema.test.ts");
    assert.match(ofRule.answer, /^passed: [^\n]+\n3 tests passed, 0 failed, 0 skipped, in 3 files\./);
    for (const wrong of ["", "tests/gone.test.ts", "tests", "server/value.ts", "tests/*.test.ts"]) {
      const { code, answer } = await run("tests/value.test.ts", wrong);
      assert.deepEqual([code, answer], [2, `failed: These aren't test files, such as tests/state.test.ts: ${JSON.stringify(wrong)}\n`]);
    }
  });

  test("with names and without them, a rule that fails makes the command fail with its file, and the one of the command runs when the command changes", async (context) => {
    const { write, run, whole } = repository(context, quick);
    write("server/value.ts", "export const value = 2;\n");
    write("tests/schema.test.ts", `import test from "node:test";\ntest("a published migration never changes", () => { throw new Error("it changed"); });\n`);
    for (const names of [[], ["tests/value.test.ts"]]) {
      const { code, answer } = await run(...names);
      assert.match(answer, /^failed: tests\n3 tests passed, 1 failed[^]*^tests: tests\/schema\.test\.ts:2 a published migration never changes\nit changed$/m);
      assert.equal(code, 1);
      assert.doesNotMatch(whole(), /the rule of command-name/);
    }
    write("server/command/words.ts", "export const words = 1;\n");
    for (const names of [[], ["tests/value.test.ts"]]) {
      await run(...names);
      assert.match(whole(), /the rule of command-name/);
    }
  });

  test("a rule whose file doesn't exist stops the command and is named", async (context) => {
    const { remove, run } = repository(context, quick);
    remove("tests/imports.test.ts");
    const { code, answer } = await run("tests/value.test.ts");
    assert.deepEqual([code, answer], [2, "failed: These tests of the rules of the repository don't exist: tests/imports.test.ts. Correct their names in scripts/changed/choice.ts\n"]);
  });
});

test("the real hc isn't found while the real tests are left out", (context) => {
  const before = process.env.AGENTS_GUILD_WITHOUT_REAL;
  context.after(() => {
    delete process.env.AGENTS_GUILD_WITHOUT_REAL;
    if (before !== undefined) process.env.AGENTS_GUILD_WITHOUT_REAL = before;
  });
  process.env.AGENTS_GUILD_WITHOUT_REAL = "1";
  assert.equal(realHc(), null);
});
