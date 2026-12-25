import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { suite, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { realHc } from "./sessions.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const passes = `import test from "node:test";\nimport { value } from "../server/value.ts";\ntest("maple", () => void value);\n`;
const real = `test("real hc: biscuit", { skip: process.env.AGENTS_GUILD_WITHOUT_REAL ? "left out" : false }, () => { throw new Error("it ran"); });\n`;

function repository(context: TestContext, { fast = true }: { fast?: boolean } = {}) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-changed-")));
  context.after(() => rmSync(folder, { recursive: true }));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const git = (...words: readonly string[]) => execFileSync("git", ["-c", "user.name=maple", "-c", "user.email=maple@example.com", "-c", "commit.gpgsign=false", ...words], { cwd: folder, stdio: "ignore" });
  ["scripts/changed.ts", "scripts/changed", ...(fast ? [] : ["package.json", "tsconfig.json", "web/tsconfig.json", ".oxlintrc.json", "vite.config.ts"])].forEach((path) => cpSync(join(root, path), join(folder, path), { recursive: true }));
  if (fast) write("package.json", JSON.stringify({ type: "module", scripts: { build: "true", lint: "true", types: "true" } }));
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  write(".gitignore", "node_modules\ndist\n.local\n");
  write("web/index.html", "<title>Page</title>\n");
  write("web/page.ts", "export const page = 1;\n");
  write("server/value.ts", "export const value = 1;\n");
  write("tests/value.test.ts", passes);
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message=first");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const run = (...files: readonly string[]) => stoppedAt(".local/never", ...files);
  const stoppedAt = (text: string, ...files: readonly string[]) =>
    new Promise<{ code: number | null; answer: string }>((resolve) => {
      const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
      const child = spawn(process.execPath, [join(folder, "scripts/changed.ts"), ...files], { cwd: folder, env: environment, stdio: ["ignore", "pipe", "pipe"] });
      let answer = "";
      [child.stdout, child.stderr].forEach((stream) => stream.on("data", (data) => void (answer += data)));
      const look = setInterval(() => {
        if (!existsSync(join(folder, text))) return;
        clearInterval(look);
        child.kill("SIGTERM");
      }, 20);
      child.on("close", (code) => {
        clearInterval(look);
        resolve({ code, answer });
      });
    });
  const commitAsMain = () => {
    git("add", ".");
    git("commit", "--quiet", "--message=second");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
  };
  const exists = (path: string) => existsSync(join(folder, path));
  return { write, run, commitAsMain, stoppedAt, exists, read: (path: string) => readFileSync(join(folder, path), "utf8"), whole: () => readFileSync(join(folder, ".local/changed.txt"), "utf8") };
}

suite("npm run changed", { concurrency: 3, timeout: 60_000 }, () => {
  test("a change that isn't committed runs its tests, leaves the real ones out and answers in a few lines", async (context) => {
    const { write, run, whole } = repository(context, { fast: false });
    write("server/value.ts", "export const value = 2;\n");
    write("tests/new.test.ts", `${passes}${real}test("later", { skip: true }, () => {});\n`);
    const { code, answer } = await run();
    assert.equal(answer, "passed: types, lint, build, tests\n2 tests passed, 0 failed, 1 skipped, in 2 files. 1 real test left out.\nWhole output: .local/changed.txt\n");
    assert.equal(code, 0);
    ["$ tsc", "$ vue-tsc", "$ oxlint", "$ vite build", "maple"].forEach((text) => assert.ok(whole().includes(text), text));
  });

  test("a failure in the types of each side, in the lint and in a test appear in one run, each with its place", async (context) => {
    const { write, run } = repository(context, { fast: false });
    write("server/value.ts", `export const value: number = "one";\n`);
    write("web/page.ts", `export const page: number = "one";\n`);
    write("server/other.ts", "export var other = 1;\n");
    write("tests/value.test.ts", `import assert from "node:assert/strict";\n${passes}test("group", async (context) => {\n  await context.test("inside", () => {\n    assert.equal(value, 3);\n  });\n});\n`);
    write("tests/broken.test.ts", `throw new Error("it doesn't load");\n`);
    write("tests/empty.test.ts", "export const nothing = 1;\n");
    const { code, answer } = await run();
    const expected = [/^failed: types, lint, tests$/m, /^types: server\/value\.ts\(1,14\): error/m, /^types: web\/page\.ts\(1,14\): error/m, /^lint: server\/other\.ts:1:8: /m, /^tests: tests\/value\.test\.ts:7 inside$/m, /^tests: tests\/broken\.test\.ts$/m, /it doesn't load/, /^tests: tests\/empty\.test\.ts has no test$/m, /^1 test passed, 2 failed/m];
    expected.forEach((line) => assert.match(answer, line));
    assert.doesNotMatch(answer, /subtest failed/);
    assert.equal(code, 2);
  });

  test("a run without any test fails", async (context) => {
    const { code, answer } = await repository(context).run();
    assert.match(answer, /^failed: tests\n0 tests passed[^]*No test was chosen/);
    assert.equal(code, 1);
  });

  for (const changed of ["page-tests/team.ts", "docs/plan.md"]) {
    test(`a change only in ${changed} passes without a test and says why, and a broken type still fails it`, async (context) => {
      const { write, run } = repository(context);
      write(changed, changed.endsWith(".ts") ? "export const changed = 1;\n" : "changed\n");
      const passed = await run();
      assert.match(passed.answer, /^passed: types, lint, build\nNo test of tests\/ was chosen\. The tests of page-tests\/ run on GitHub/);
      assert.equal(passed.code, 0);
    });
  }

  test("with a change only in documents, a broken type still fails the command", async (context) => {
    const { write, run, commitAsMain } = repository(context, { fast: false });
    write("server/value.ts", `export const value: number = "one";\n`);
    commitAsMain();
    write("docs/plan.md", "changed\n");
    const { code, answer } = await run();
    assert.match(answer, /^failed: types\nNo test of tests/);
    assert.equal(code, 2);
  });

  test("a run whose only tests are real fails", async (context) => {
    const { write, run } = repository(context);
    write("tests/value.test.ts", `import test from "node:test";\n${real}`);
    const { code, answer } = await run();
    assert.match(answer, /^failed: tests\n0 tests passed[^]*nothing was tested/);
    assert.equal(code, 1);
  });

  for (const [moment, file] of [["before the tests", ".local/changed.txt"], ["during a test", "started"]] as const) {
    test(`a run that is stopped ${moment} fails, says it and ends its test`, async (context) => {
      const { write, stoppedAt, exists, read } = repository(context);
      write("tests/value.test.ts", `import { writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("slow", async () => {\n  writeFileSync("started", String(process.pid));\n  await new Promise((resolve) => setTimeout(resolve, 10_000));\n  writeFileSync("ended", "");\n});\n`);
      const { code, answer } = await stoppedAt(file);
      assert.match(answer, /^failed: [^]*^tests: Stopped before the end$/m);
      assert.equal(code, 1);
      if (exists("started")) {
        const pid = Number(read("started"));
        const limit = Date.now() + 2000;
        while (Date.now() < limit) {
          try { process.kill(pid, 0); } catch { break; }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      assert.equal(exists("ended"), false);
    });
  }

  test("the files that are named take the place of the choice, and a name that isn't a test file runs nothing", async (context) => {
    const { write, run } = repository(context);
    write("tests/other.test.ts", `throw new Error("not named");\n`);
    const named = await run("tests/value.test.ts");
    assert.match(named.answer, /^passed: [^\n]+\n1 test passed, 0 failed, 0 skipped, in 1 file\./);
    for (const wrong of ["", "tests/gone.test.ts", "tests", "server/value.ts", "tests/*.test.ts"]) {
      const { code, answer } = await run("tests/value.test.ts", wrong);
      assert.deepEqual([code, answer], [2, `failed: These aren't test files, such as tests/state.test.ts: ${JSON.stringify(wrong)}\n`]);
    }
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
