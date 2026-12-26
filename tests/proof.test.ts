import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { suite, test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { answerOfRepeat, answerOfRules, type Ran, verdictOf } from "../scripts/proof/answer.ts";
import { follow, mostTimesMissing } from "../scripts/proof/follow.ts";
import { broken, requestOf } from "../scripts/proof/request.ts";
import { problemInCode, runsOfReport } from "../scripts/proof/runs.ts";
import { withoutMaintenance } from "./repositories.ts";
import { endProcess, isAlive, processIn } from "./processes.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const rule = { file: "server/value.ts", old: "1", new: "2", test: "tests/value.test.ts", name: "maple" };
const ran = (change: Partial<Ran> = {}): Ran => ({ passed: 0, failed: 0, skipped: 0, problem: null, ...change });
const refused = (value: unknown, message: RegExp) => assert.throws(() => requestOf(JSON.stringify(value)), message, JSON.stringify(value));
const verdict = (state: "noticed" | "unnoticed" | "error", reason = "") => ({ rule, state, reason });
const spec = (title: string, ...status: readonly string[]) => ({ title, tests: status.map((each) => ({ results: [{ status: each }] })) });

test("a request is a list of rules or one test to repeat, and anything else is refused", () => {
  assert.deepEqual(requestOf(JSON.stringify([rule])), { rules: [rule] });
  const repeat = { test: "page-tests/page.spec.ts", name: "maple", times: 20 };
  assert.deepEqual(requestOf(JSON.stringify({ repeat })), { repeat });
  refused([], /from 1 to 100 rules/);
  refused(Array.from({ length: 101 }, () => rule), /from 1 to 100 rules/);
  refused([rule, { ...rule, name: undefined }], /rule 2 needs the texts .* Look at: name/);
  refused([{ ...rule, more: "x" }], /Look at: more/);
  ["../value.ts", "/etc/hosts", "server/../../value.ts", ""].forEach((file) => refused([{ ...rule, file }], /outside the repository/));
  ["server/value.ts", "page-tests/page.spec.ts", "tests/../value.test.ts"].forEach((path) => refused([{ ...rule, test: path }], /needs a file such as/));
  refused([{ ...rule, old: "" }], /changes nothing/);
  refused([{ ...rule, new: "1" }], /changes nothing/);
  refused([{ ...rule, name: " " }], /no name/);
  refused([{ ...rule, name: "real hc: maple" }], /real test/);
  [0, 101, 1.5, "20"].forEach((times) => refused({ repeat: { ...repeat, times } }, /from 1 to 100/));
  refused({ repeat: { ...repeat, name: "real hc: maple" } }, /real test/);
  refused(null, /the repeat needs a file/);
});

test("the old text is replaced only when it appears once, and the new one is taken as it is", () => {
  assert.equal(broken("a 1 b", { ...rule, new: "$&" }), "a $& b");
  assert.throws(() => broken("a 1 1", rule), /appears 2 times in server\/value\.ts/);
  assert.throws(() => broken("a", rule), /appears 0 times/);
});

test("only a named test that fails counts as noticed", () => {
  assert.equal(verdictOf(rule, ran({ failed: 1 })).state, "noticed");
  assert.equal(verdictOf(rule, ran({ passed: 1 })).state, "unnoticed");
  assert.equal(verdictOf(rule, ran({ problem: "SyntaxError: x" })).state, "error");
  assert.equal(verdictOf(rule, ran()).state, "error");
});

test("the answer lists what wasn't noticed apart from the errors, and passes only without both", () => {
  assert.deepEqual(answerOfRules([verdict("noticed"), verdict("unnoticed"), verdict("error", "no test has this name")]), {
    passes: false,
    lines: ["3 rules: 1 noticed, 1 not noticed, 1 with an error", "not noticed: 2. server/value.ts: 1 (maple)", "error: 3. server/value.ts: 1: no test has this name"],
  });
  assert.deepEqual([[verdict("noticed")], [verdict("unnoticed")], [verdict("error")]].map((each) => answerOfRules(each).passes), [true, false, false]);
});

test("a repeated test says how many failed, and a run without a result isn't a pass", () => {
  const repeat = { test: rule.test, name: "maple", times: 3 };
  const passed = ran({ passed: 1 });
  assert.deepEqual(answerOfRepeat(repeat, [passed, passed, passed]), { passes: true, lines: ["maple: 0 of 3 failed"] });
  assert.deepEqual(answerOfRepeat(repeat, [passed, ran({ failed: 1 }), passed]), { passes: false, lines: ["maple: 1 of 3 failed"] });
  assert.deepEqual(answerOfRepeat(repeat, [ran(), ran(), ran()]), { passes: false, lines: ["maple: 0 of 3 failed", "error: 3 didn't run: no test has this name"] });
  assert.deepEqual(answerOfRepeat(repeat, [passed]), { passes: false, lines: ["maple: 0 of 3 failed", "error: 2 left no result"] });
});

test("the report of the page tests gives one result for each time, only of the named test", () => {
  const report = { suites: [{ specs: [spec("maple", "passed", "failed"), spec("a maple", "failed")], suites: [{ specs: [spec("maple", "timedOut", "skipped")] }] }] };
  assert.deepEqual(runsOfReport(report, "maple"), [ran({ passed: 1 }), ran({ failed: 1 }), ran({ failed: 1 }), ran({ skipped: 1 })]);
});

test("a changed file that isn't code is found, also when only Node refuses it, and types aren't a mistake", () => {
  const good = `import type { A } from "./gone.ts";\nexport const a: A = await one(1);\n`;
  assert.equal(problemInCode("server/a.ts", good), null);
  assert.equal(problemInCode("web/A.vue", `<script setup lang="ts">\n${good.replace("export ", "")}</script>\n<template><p>one</p></template>`), null);
  assert.equal(problemInCode("docs/guide.md", "= = 1"), null);
  assert.ok(problemInCode("server/a.ts", `import { a } from "./a.ts" = = 1;`));
  assert.match(problemInCode("server/a.ts", "const a = 1;\nconst a = 2;") ?? "", /already been declared/);
  assert.ok(problemInCode("web/A.vue", `<script setup lang="ts">const a = = 1;</script>`));
  assert.ok(problemInCode("web/A.vue", "<template><p>one</template"));
});

const missing = () => Object.assign(new Error("Command failed"), { stderr: "failed to get run: HTTP 404: Not Found (https://api.github.com/)" });
const ended = (conclusion: string) => JSON.stringify({ status: "completed", conclusion });
const log = "proof\tstep\t2026-01-01T00:00:00.0Z noise\nproof\tstep\t2026-01-01T00:00:00.0Z proof: 1 rules: 1 noticed\n";

async function followed(...answers: readonly (string | Error)[]) {
  const left = [...answers];
  const waits: number[] = [];
  const read = (): string => {
    const answer = left.shift() ?? missing();
    if (typeof answer === "string") return answer;
    throw answer;
  };
  const answer = await follow("123", { read, wait: async (milliseconds) => void waits.push(milliseconds) });
  return { answer, waits, left };
}

test("a run that GitHub shows late, or hides again, gives its own result", async () => {
  const running = JSON.stringify({ status: "in_progress", conclusion: "" });
  const lines = ["1 rules: 1 noticed"];
  const late = await followed(missing(), missing(), running, missing(), ended("success"), missing(), ended("success"), log);
  assert.deepEqual(late, { answer: { kind: "ended", passes: true, lines }, waits: Array.from({ length: 5 }, () => 10_000), left: [] });
  assert.deepEqual((await followed(missing(), ended("failure"), log)).answer, { kind: "ended", passes: false, lines });
  assert.deepEqual((await followed(ended("success"), "noise")).answer, { kind: "ended", passes: false, lines: [] });
});

test("a run that never appears is not known, and only the time without it counts", async () => {
  const hidden = Array.from({ length: mostTimesMissing - 1 }, missing);
  const never = await followed();
  assert.deepEqual([never.answer, never.waits.length], [{ kind: "notKnown" }, mostTimesMissing]);
  const seen = await followed(...hidden, JSON.stringify({ status: "queued", conclusion: "" }), ...hidden, ended("success"), log);
  assert.equal(seen.answer.kind, "ended");
});

test("another error of GitHub ends the wait at once", async () => {
  const refusal = Object.assign(new Error("Command failed"), { stderr: "HTTP 403: Resource not accessible (https://api.github.com/actions/runs/404)" });
  await assert.rejects(followed(missing(), refusal), refusal);
});

function repository(context: TestContext) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-proof-test-")));
  const folder = join(place, "code");
  context.after(() => rmSync(place, { recursive: true }));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const git = (...words: readonly string[]) => execFileSync("git", [...withoutMaintenance, "-c", "user.name=maple", "-c", "user.email=maple@example.com", "-c", "commit.gpgsign=false", ...words], { cwd: folder, stdio: "ignore" });
  ["scripts/proof.ts", "scripts/proof", "scripts/wait.ts", "package.json"].forEach((path) => cpSync(join(root, path), join(folder, path), { recursive: true }));
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  write(".gitignore", "node_modules\n");
  write("server/value.ts", "export const value = 1;\nexport const other = 5;\n");
  write("tests/value.test.ts", `import assert from "node:assert/strict";
import { suite, test } from "node:test";
import { value } from "../server/value.ts";
test("maple", () => assert.equal(value, 1));
suite("group", () => void test("biscuit (a+b)", () => assert.equal(value, 1)));
test("a maple", () => assert.fail("not named"));
test("broken", () => assert.fail("always"));
test("skipped", { skip: true }, () => {});
`);
  git("init", "--quiet", "--initial-branch=GUILD-1");
  git("add", ".");
  git("commit", "--quiet", "--message=first");
  const run = (script: string, words: readonly string[], more: Record<string, string>) =>
    new Promise<{ code: number | null; lines: readonly string[] }>((resolve) => {
      const { NODE_TEST_CONTEXT: _, ...environment } = process.env;
      const child = spawn(process.execPath, [join(folder, script), ...words], { cwd: folder, env: { ...environment, ...more }, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      [child.stdout, child.stderr].forEach((stream) => stream.on("data", (data) => void (output += data)));
      child.on("close", (code) => resolve({ code, lines: output.trim().split("\n") }));
    });
  return { place, folder, write, git, run };
}

const answerOf = ({ code, lines }: { readonly code: number | null; readonly lines: readonly string[] }) => ({ code, lines: lines.filter((line) => line.startsWith("proof: ")) });
const onGitHub = (context: TestContext, request: unknown) => repository(context).run("scripts/proof/run.ts", [], { PROOF: JSON.stringify(request) }).then(answerOf);

suite("npm run proof", { concurrency: 3, timeout: 60_000 }, () => {
  test("each rule is broken in a copy of its own, and each kind of problem appears apart", async (context) => {
    const { code, lines } = await onGitHub(context, [
      rule,
      { ...rule, old: "value = 1", new: "value = 2", name: "biscuit (a+b)" },
      { ...rule, old: "other = 5", new: "other = 6" },
      { ...rule, old: "gone" },
      { ...rule, old: "export const" },
      { ...rule, name: "nobody" },
      { ...rule, name: "broken" },
      { ...rule, name: "skipped" },
      { ...rule, old: "value = 1", new: "value = = 1" },
    ]);
    assert.deepEqual(lines.slice(0, 7), [
      "proof: 9 rules: 2 noticed, 1 not noticed, 6 with an error",
      "proof: not noticed: 3. server/value.ts: other = 5 (maple)",
      "proof: error: 4. server/value.ts: gone: the old text appears 0 times in server/value.ts, and must appear once",
      "proof: error: 5. server/value.ts: export const: the old text appears 2 times in server/value.ts, and must appear once",
      "proof: error: 6. server/value.ts: 1: no test has this name",
      "proof: error: 7. server/value.ts: 1: the test already fails without the change",
      "proof: error: 8. server/value.ts: 1: the test is skipped on GitHub",
    ]);
    assert.match(lines[7] ?? "", /^proof: error: 9\. .*the changed file isn't valid code: /);
    assert.equal(code, 1);
  });

  test("a syntax error in a file that another process or the test itself loads is an error", async (context) => {
    const { write, run, git } = repository(context);
    write("tests/late.test.ts", `import assert from "node:assert/strict";\nimport { execFileSync } from "node:child_process";\nimport test from "node:test";\ntest("process", () => void execFileSync(process.execPath, ["server/value.ts"], { stdio: "ignore" }));\ntest("import", async () => assert.equal((await import("../server/value.ts")).value, 1));\n`);
    git("add", ".");
    const { code, lines } = answerOf(await run("scripts/proof/run.ts", [], { PROOF: JSON.stringify(["process", "import"].map((name) => ({ ...rule, old: "value = 1", new: "value = = 1", test: "tests/late.test.ts", name }))) }));
    assert.equal(lines[0], "proof: 2 rules: 0 noticed, 0 not noticed, 2 with an error");
    assert.equal(code, 1);
  });

  test("a rule that leaves something open doesn't hide the answer of the others", async (context) => {
    const { write, run, git } = repository(context);
    write("tests/open.test.ts", `import { createServer } from "node:http";\nimport test from "node:test";\nimport { value } from "../server/value.ts";\ntest("opens", () => { if (value !== 1) createServer().listen(0); });\n`);
    git("add", ".");
    const { code, lines } = answerOf(await run("scripts/proof/run.ts", [], { PROOF: JSON.stringify([{ ...rule, old: "value = 1", new: "value = 2", test: "tests/open.test.ts", name: "opens" }, rule]) }));
    assert.deepEqual([code, lines], [1, ["proof: 2 rules: 1 noticed, 1 not noticed, 0 with an error", "proof: not noticed: 1. server/value.ts: value = 1 (opens)"]]);
  });

  test("a file that never ends is stopped at its limit, and its process ends", async (context) => {
    const { folder, write, run } = repository(context);
    write("tests/stuck.test.ts", `import { writeFileSync } from "node:fs";\nimport test from "node:test";\nwriteFileSync("pid", String(process.pid));\ntest("stuck", () => { for (;;); });\n`);
    write("scripts/stuck.ts", `import { runTest } from "./proof/runs.ts";\nconsole.log((await runTest(${JSON.stringify(folder)}, "tests/stuck.test.ts", "stuck", 1500)).problem);\nprocess.exit();\n`);
    assert.deepEqual((await run("scripts/stuck.ts", [], {})).lines, ["it didn't end in 1.5 seconds"]);
    // The system takes a moment to end the process, and more when the computer is busy.
    const pid = processIn(readFileSync(join(folder, "pid"), "utf8")) ?? assert.fail("the test ended before it wrote its number");
    const limit = Date.now() + 5000;
    while (isAlive(pid) && Date.now() < limit) await wait(20);
    if (!isAlive(pid)) return;
    endProcess(pid, "SIGKILL");
    assert.fail("the process went on after its limit");
  });

  test("a repeated test runs as many times as asked", async (context) => {
    const { folder, write, run } = repository(context);
    write("tests/count.test.ts", `import assert from "node:assert/strict";\nimport { mkdirSync, readdirSync, writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("counts", () => {\n  writeFileSync(\`ran-\${process.pid}\`, "");\n  try { mkdirSync("first"); } catch { return; }\n  assert.fail("the first time");\n});\n`);
    const { code, lines } = answerOf(await run("scripts/proof/run.ts", [], { PROOF: JSON.stringify({ repeat: { test: "tests/count.test.ts", name: "counts", times: 6 } }) }));
    assert.deepEqual([code, lines], [1, ["proof: counts: 1 of 6 failed"]]);
    const count = execFileSync("ls", [folder], { encoding: "utf8" }).split("\n").filter((name) => name.startsWith("ran-")).length;
    assert.equal(count, 6);
  });

  test("the command sends the list for the pushed branch and prints only the answer", async (context) => {
    const { place, folder, write, git, run } = repository(context);
    const gh = join(place, "gh");
    writeFileSync(gh, `#!/bin/sh
printf '%s\\n' "$@" >> "${place}/sent"
case "$2" in
  run) echo "https://github.com/maple/code/actions/runs/123" ;;
  view)
    [ -e "${place}/refused" ] && { echo "HTTP 403: Forbidden" >&2; exit 1; }
    [ "$4" = --json ] && { echo '{"status":"completed","conclusion":"success"}'; exit; }
    printf 'proof\\tstep\\t2026-01-01T00:00:00.0Z noise\\nproof\\tstep\\t2026-01-01T00:00:00.0Z proof: 1 rules: 1 noticed\\n' ;;
esac
`);
    chmodSync(gh, 0o755);
    write("../rules.json", JSON.stringify([rule], null, 2));
    const send = () => run("scripts/proof.ts", ["rules", join(place, "rules.json")], { PATH: `${place}${delimiter}${process.env.PATH}` });
    execFileSync("git", ["init", "--quiet", "--bare", join(place, "remote")]);
    git("remote", "add", "origin", join(place, "remote"));
    assert.deepEqual(await send(), { code: 2, lines: ["failed: Push GUILD-1 first: GitHub doesn't have your last commit"] });
    git("push", "--quiet", "origin", "GUILD-1");
    assert.deepEqual(await send(), { code: 0, lines: ["1 rules: 1 noticed", "https://github.com/maple/code/actions/runs/123"] });
    assert.deepEqual(readFileSync(join(place, "sent"), "utf8").split("\n").slice(0, 7), ["workflow", "run", "proof.yml", "--ref", "GUILD-1", "--raw-field", `request=${JSON.stringify([rule])}`]);
    write("../refused", "");
    assert.deepEqual(await send(), { code: 2, lines: ["GitHub started the run, so don't ask for it again: https://github.com/maple/code/actions/runs/123", "failed: HTTP 403: Forbidden"] });
    writeFileSync(join(folder, "server/value.ts"), "changed");
    assert.match((await send()).lines[0] ?? "", /appears 0 times/);
    writeFileSync(join(folder, "tests/value.test.ts"), "changed");
    git("checkout", "--", "server/value.ts");
    assert.match((await send()).lines[0] ?? "", /Commit and push your changes first/);
    const wrong = await run("scripts/proof.ts", ["repeat", "tests/value.test.ts"], {});
    assert.match(wrong.lines[0] ?? "", /^failed: Use: npm run proof/);
  });
});
