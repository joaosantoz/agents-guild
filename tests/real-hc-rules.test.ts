import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isNeeded, problemsOf, type Test } from "../scripts/real-hc/rules.ts";

const one: Test = { file: "tests/a.test.ts", name: "real one", result: "passed" };
const two: Test = { file: "tests/b.test.ts", name: "real one", result: "passed" };

test("the tests with the real hc run for a change of the app, of a test, of a package or of a path that isn't known", () => {
  for (const path of ["server/main.ts", "web/main.ts", "contract/queue.ts", "development/child.ts", "tests/sessions.ts", "package.json", "package-lock.json", "vite.config.ts", "new/file.ts", "scripts/real-hc.ts", "scripts/real-hc/rules.ts", ".github/workflows/real-hc.yml"])
    assert.ok(isNeeded(["README.md", path]), path);
});

test("they don't run for a change of only the documents, the tools or the tests of the page", () => {
  assert.equal(isNeeded(["README.md", "docs/guide.md", "docs/probes/a.mjs", "page-tests/package.json", "scripts/changed.ts", ".github/workflows/checks.yml", ".oxlintrc.json"]), false);
  assert.equal(isNeeded([]), false);
});

test("the run is right only if every test of the code ran and passed", () => {
  assert.deepEqual(problemsOf([one, two], [two, one]), []);
  assert.deepEqual(problemsOf([one, two], [one]), ["didn't run: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one, two], [one, { ...two, result: "skipped" }]), ["skipped: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one, two], [one, { ...two, result: "failed" }]), ["failed: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one], [one, two]), ["2 tests passed, and the code has 1"]);
  assert.deepEqual(problemsOf([one, { ...two, result: "failed" }], [one]), ["failed: tests/b.test.ts: real one"], "a failure while they are listed");
  assert.deepEqual(problemsOf([], []), ["No test with the real hc was found"]);
});

const workflow = readFileSync(new URL("../.github/workflows/real-hc.yml", import.meta.url), "utf8");
const lastJob = workflow.slice(workflow.indexOf("\n  answer:"));

test("the check that main asks for passes only if the tests passed, or if nothing needs them", () => {
  const command = /- run: (.+)/.exec(lastJob)?.[1] ?? assert.fail("no command");
  const results = ["success", "failure", "cancelled", "skipped"];
  const answers = results.flatMap((choose) => ["true", "false", ""].flatMap((needed) => results.map((tests) => `${choose} ${needed} ${tests}`)));
  const passed = answers.filter((answer) => spawnSync("/bin/sh", ["-c", command], { env: { RESULTS: answer } }).status === 0);
  assert.deepEqual(passed, ["success true success", "success false skipped"]);
});

test("that check always answers, with a name that no other run has", () => {
  assert.match(lastJob, /^    if: always\(\)$/m);
  assert.match(lastJob, /^    needs: \[choose, real-hc\]$/m);
  assert.match(lastJob, /^    name: \$\{\{ github\.event_name == 'pull_request' && 'real hc' \|\| 'real hc, outside a pull request' \}\}$/m);
});
