import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const checks = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
const [, jobs = ""] = checks.split(/^jobs:$/m);
const jobOf = (name: string) => new RegExp(`^ {2}${name}:\\n(?:(?: {4}.*)?\\n)+`, "m").exec(jobs)?.[0] ?? assert.fail(`no job ${name}`);
const listAt = (name: string, job: string) => (new RegExp(`^ +${name}: \\[(.*)\\]$`, "m").exec(jobOf(job))?.[1] ?? assert.fail(`no ${name}`)).split(", ").map((item) => item.replaceAll('"', ""));

test("the last check waits for every other job, and passes only if each one ended with success", () => {
  const names = [...jobs.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name);
  assert.deepEqual(listAt("needs", "all"), names.filter((name) => name !== "all"));
  assert.match(jobs, /^ {4}if: always\(\)$/m);
  const [, expected] = /test "\$RESULTS" = "(.*)"/.exec(jobs) ?? [];
  assert.equal(expected, listAt("needs", "all").map(() => "success").join(" "));
});

for (const [job, name] of [["tests", "tests"], ["page", "tests of the page"]] as const) {
  test(`the parts of the ${name} are the whole suite`, () => {
    const parts = listAt("part", job);
    assert.deepEqual(parts, parts.map((_, index) => `${index + 1}/${parts.length}`));
    assert.match(jobOf(job), /TEST_PART: \$\{\{ matrix\.part \}\}/);
  });
}

test("each part of the page runs only its own tests, and keeps its traces under its own name", () => {
  const page = jobOf("page");
  assert.match(page, /npm test -- --shard="\$TEST_PART"/);
  assert.match(page, /name: page-traces-\$\{\{ strategy\.job-index \}\}/);
});

test("a run of the tests with the real hc is replaced only by a newer one of the same branch and system", () => {
  const workflow = readFileSync(new URL("../.github/workflows/real-hc.yml", import.meta.url), "utf8");
  const [, group = ""] = /^ {6}group: (.*)$/m.exec(workflow) ?? [];
  assert.deepEqual([...group.matchAll(/\$\{\{ (.*?) \}\}/g)].map(([, value]) => value), ["github.ref", "inputs.system"]);
  assert.doesNotMatch(workflow, /cancel-in-progress/);
});

test("on GitHub, the tests of the page print only the failures and keep the times beside the traces", () => {
  const config = readFileSync(new URL("../page-tests/playwright.config.ts", import.meta.url), "utf8");
  const [, onGitHub = "", onComputer] = /reporter: process\.env\["GITHUB_ACTIONS"\] \? (.*) : (.*),$/m.exec(config) ?? [];
  assert.equal(onGitHub, '[["failures"], ["json", { outputFile: "test-results/results.json" }]]');
  assert.equal(onComputer, '"list"');
  assert.match(jobOf("page"), /^ {10}path: page-tests\/test-results$/m);
});
