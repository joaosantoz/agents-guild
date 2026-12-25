import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isNeeded, problemsOf, type Test } from "../scripts/real-hc/rules.ts";

const one: Test = { file: "tests/a.test.ts", name: "real one", result: "passed" };
const two: Test = { file: "tests/b.test.ts", name: "real one", result: "passed" };

test("the tests with the real hc run for a change of the app, of a test, of a package or of a path that isn't known", () => {
  for (const path of ["server/main.ts", "web/main.ts", "contract/queue.ts", "tests/sessions.ts", "package.json", "package-lock.json", "vite.config.ts", "new/file.ts", "scripts/real-hc.ts", "scripts/real-hc/rules.ts", ".github/workflows/real-hc.yml"])
    assert.ok(isNeeded(["README.md", path]), path);
});

test("they don't run for a change of only the documents, the tools or the tests of the page", () => {
  assert.equal(isNeeded(["README.md", "docs/plan.md", "docs/probes/a.mjs", "page-tests/package.json", "development/child.ts", "scripts/changed.ts", ".github/workflows/checks.yml", ".oxlintrc.json"]), false);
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

test("the job that main asks for doesn't wait for these tests", () => {
  assert.doesNotMatch(readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8"), /real-hc/);
});
