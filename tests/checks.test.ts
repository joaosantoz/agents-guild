import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { answerOfFailed, answerOfOthers } from "../scripts/checks/answer.ts";
import { type FailedJob, jobsOf } from "../scripts/checks/jobs.ts";
import { mostLooks, outcomeFor } from "../scripts/checks/outcome.ts";

const commit = "a".repeat(40);
const newer = "b".repeat(40);
const run = { id: 7, url: "https://github.com/maple/code/actions/runs/7" };
const check = (conclusion: string | null) => ({ status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion });
const suite = (conclusion: string | null, all?: string | null, more: { readonly id?: number; readonly event?: string; readonly file?: string } = {}) => ({
  ...check(conclusion),
  workflowRun: { databaseId: more.id ?? run.id, url: run.url, event: more.event ?? "pull_request", workflow: { resourcePath: `/maple/code/actions/workflows/${more.file ?? "checks.yml"}` } },
  checkRuns: { nodes: all === undefined ? [] : [check(all)] },
});
const other = { ...check("SUCCESS"), workflowRun: null, checkRuns: { nodes: [] } };
const pull = (headRefOid = commit, mergeable = "UNKNOWN", state = "OPEN") => ({ number: 5, state, headRefOid, mergeable });
const looked = (suites: readonly unknown[], pulls: readonly unknown[] = [pull()]) => ({ oid: commit, associatedPullRequests: { nodes: pulls }, checkSuites: { nodes: suites } });
const refusal = (stderr: string, status = 1) => Object.assign(new Error("gh"), { stderr, status });

const say = (value: unknown) => `cat <<'E'\n${JSON.stringify(value)}\nE`;
const gitHubSays = (suites: readonly unknown[]) => say({ data: { repository: { object: looked(suites) } } });

// The last answer stays.
async function wait(...answers: readonly unknown[]) {
  let looks = 0;
  const outcome = await outcomeFor(commit, {
    read: () => {
      const next = answers[Math.min(looks, answers.length - 1)];
      looks += 1;
      if (next instanceof Error) throw next;
      return JSON.stringify({ data: { repository: { object: next } } });
    },
    wait: async () => {},
  });
  const { code, text } = outcome.kind === "failed" ? { code: 1, text: "failed" } : answerOfOthers(commit, outcome);
  return { looks, code, text, kind: outcome.kind };
}

test("right after a push, nothing is green before the check all of that commit ends", async () => {
  const { looks, code } = await wait(looked([other]), looked([other, suite(null)]), looked([other, suite(null, null)]), looked([other, suite("SUCCESS", "SUCCESS")]));
  assert.deepEqual([looks, code], [4, 0]);
  const elsewhere = looked([other, suite("SUCCESS", "SUCCESS", { file: "page.yml" })]);
  assert.deepEqual([(await wait(elsewhere)).kind, (await wait(elsewhere)).looks], ["tooLong", mostLooks.missing]);
});

test("a check all that failed counts only when the run is over, because a job can be running again", async () => {
  assert.deepEqual((await wait(looked([suite(null, "FAILURE")]), looked([suite("SUCCESS", "SUCCESS")]))).code, 0);
  assert.deepEqual((await wait(looked([suite("FAILURE", "FAILURE")]))).kind, "failed");
  assert.deepEqual((await wait(looked([suite("STARTUP_FAILURE")]))).kind, "failed");
});

test("the newest run of the commit decides", async () => {
  const suites = [suite("SUCCESS", "SUCCESS", { id: 1 }), suite("FAILURE", "FAILURE", { id: 2 })];
  assert.equal((await wait(looked(suites))).kind, "failed");
  assert.equal((await wait(looked(suites.toReversed()))).kind, "failed");
});

test("a newer push, a cancelled run and a conflict have their own words and codes, also when all is green", async () => {
  for (const suites of [[], [suite(null)], [suite("CANCELLED", "FAILURE")], [suite("SUCCESS", "SUCCESS")]]) assert.deepEqual((await wait(looked(suites, [pull(newer)]))).code, 5);
  assert.match((await wait(looked([], [pull(newer)]))).text, /^replaced: the pull request #5 has a newer push, bbbbbbbb,/);
  assert.deepEqual((await wait(looked([suite("CANCELLED", "FAILURE")]))).code, 4);
  assert.deepEqual((await wait(looked([suite("CANCELLED")]))).code, 4);
  assert.deepEqual((await wait(looked([other], [pull(commit, "CONFLICTING")]))).code, 6);
  assert.deepEqual((await wait(looked([suite("SUCCESS", "SUCCESS")], [pull(commit, "CONFLICTING")]))).code, 0);
});

test("a commit that failed in an older push still shows its failures", async () => {
  assert.equal((await wait(looked([suite("FAILURE", "FAILURE")], [pull(newer)]))).kind, "failed");
});

test("another pull request that has the commit, or one that is closed, isn't a newer push", async () => {
  const green = suite("SUCCESS", "SUCCESS");
  assert.equal((await wait(looked([green], [pull(newer), pull()]))).code, 0);
  assert.equal((await wait(looked([green], [pull(newer, "UNKNOWN", "MERGED")]))).code, 0);
  assert.equal((await wait(looked([suite("SUCCESS", "SUCCESS", { event: "push" })], [pull(newer)]))).code, 0);
});

test("every wait has a limit, and says what it waited for", async () => {
  const limits = [
    [null, mostLooks.absent, 7, /^not on GitHub: push aaaaaaaa first$/],
    [looked([]), mostLooks.missing, 3, /didn't start in 15 minutes\. Commit/],
    [looked([], []), mostLooks.missing, 3, /isn't in an open pull request/],
    [looked([suite(null)]), mostLooks.running, 3, /didn't end in about an hour/],
    [refusal("HTTP 502"), mostLooks.silent, 3, /GitHub didn't answer for 5 minutes/],
  ] as const;
  for (const [answer, most, code, words] of limits) {
    const waited = await wait(answer);
    assert.deepEqual([waited.looks, waited.code], [most, code]);
    assert.match(waited.text, words);
  }
  const turns = Array.from({ length: 1000 }, (_, index) => (index % 2 ? looked([suite(null)]) : refusal("HTTP 502")));
  assert.equal((await wait(...turns)).looks, mostLooks.running);
});

test("one answer that fails doesn't end the wait, but gh without a login does", async () => {
  assert.equal((await wait(refusal("HTTP 502"), looked([suite("SUCCESS", "SUCCESS")]))).code, 0);
  for (const error of [refusal("gh auth login", 4), refusal("HTTP 401: Bad credentials"), Object.assign(new Error("none"), { code: "ENOENT" })]) await assert.rejects(wait(error));
});

const job = (id: number, name: string, conclusion: string) => ({ id, name, conclusion, html_url: `https://github.com/maple/job/${id}` });
const logs = (answers: Readonly<Record<string, unknown>>) => {
  const asked: string[] = [];
  const read = (...words: readonly string[]) => {
    const what = words.find((word) => word in answers) ?? assert.fail(words.join(" "));
    asked.push(what);
    const answer = answers[what];
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { asked, read, wait: async () => {} };
};
const jobsAt = "repos/{owner}/{repo}/actions/runs/7/jobs?per_page=100";
const line = (text: string) => `x\ty\t2026-01-01T00:00:00.0Z ${text}\n`;
const lintLog = ["##[group]Run npm run lint", "> oxlint --deny-warnings", "##[error]server/a.ts:4:1: maple", "##[error]Process completed with exit code 1."].map(line).join("");

test("only the logs of the jobs that failed are read, each one alone, and the lint gets its rule", async () => {
  const github = logs({ [jobsAt]: { jobs: [job(1, "lint", "failure"), job(2, "unit", "success"), job(3, "page", "skipped"), job(9, "all", "failure")] }, 1: lintLog, "repos/{owner}/{repo}/check-runs/1/annotations?per_page=100": [{ title: "eslint(maple)", message: "server/a.ts:4:1: maple" }] });
  const jobs = await jobsOf(run, github);
  assert.deepEqual(jobs, { count: 3, failed: [{ name: "lint", url: "https://github.com/maple/job/1", failures: [{ where: "server/a.ts:4:1", name: "eslint(maple)", reason: "maple" }], unread: null }], notEnded: ["page"] });
  assert.equal(github.asked.filter((what) => what === "1").length, 1);
});

test("a job without a log or with one that nobody can read is named, and never disappears", async () => {
  const jobs = await jobsOf(run, logs({ [jobsAt]: { jobs: [job(1, "one", "failure"), job(2, "two", "failure"), job(3, "three", "timed_out")] }, 1: refusal("log not found"), 2: line("odd words"), 3: "" }));
  assert.deepEqual(jobs.failed.map(({ name, unread }) => [name, unread]), [["one", "GitHub didn't give its log"], ["two", "odd words"], ["three", "GitHub didn't give its log"]]);
  const { text } = answerOfFailed(commit, run, jobs);
  for (const words of ["one", "two", "three", "odd words", "https://github.com/maple/job/2", run.url]) assert.ok(text.includes(words), words);
});

test("a cancelled job that took too long is a failure, and another one only didn't end", async () => {
  const jobs = await jobsOf(run, logs({ [jobsAt]: { jobs: [job(1, "slow", "cancelled"), job(2, "stopped", "cancelled")] }, 1: line("last words") + line("##[error]The job has exceeded the maximum execution time of 5m0s"), 2: line("##[error]The operation was canceled.") }));
  assert.deepEqual([jobs.failed.map(({ name }) => name), jobs.notEnded], [["slow"], ["stopped"]]);
});

const failed = (name: string, ...reasons: readonly string[]): FailedJob => ({ name, url: "u", unread: null, failures: reasons.map((reason, index) => ({ where: `tests/a.test.ts:${index}:1`, name: "maple", reason })) });

test("the same failure in two versions of Node appears once with both names, and two different ones stay apart", () => {
  const { text, code } = answerOfFailed(commit, run, { count: 9, notEnded: [], failed: [failed("Node 26", "in /tmp/ab1 after 5ms"), failed("Node 24", "in /tmp/xyz after 71ms")] });
  assert.equal(code, 1);
  assert.equal(text.split("› maple").length - 1, 1);
  assert.match(text, /^failed: 2 of 9 jobs, commit aaaaaaaa\n/);
  assert.match(text, /in Node 24; Node 26/);
  assert.equal(answerOfFailed(commit, run, { count: 9, notEnded: [], failed: [failed("Node 26", "one"), failed("Node 24", "two")] }).text.split("› maple").length - 1, 2);
});

test("a long reason and a long list are cut, with how much was left out and every job that failed", () => {
  const long = answerOfFailed(commit, run, { count: 1, notEnded: [], failed: [failed("Node 26", "x".repeat(900))] }).text;
  assert.match(long, /\[cut: 100 more characters in the log\]/);
  const many = answerOfFailed(commit, run, { count: 2, notEnded: [], failed: [failed("Node 26", ...Array.from({ length: 13 }, () => "short")), { ...failed("page"), unread: "end" }] }).text;
  assert.match(many, /\n4 more failures in the log\nAlso failed: page\n/);
  const heavy = answerOfFailed(commit, run, { count: 1, notEnded: [], failed: [failed("Node 26", ...Array.from({ length: 10 }, () => "x".repeat(800)))] }).text;
  assert.ok(heavy.length < 6300);
  assert.match(heavy, /more failures in the log/);
});

test("the command waits for the commit of the folder and ends with the code of the answer", (context) => {
  const place = mkdtempSync(join(tmpdir(), "agents-guild-checks-test-"));
  context.after(() => rmSync(place, { recursive: true }));
  const root = fileURLToPath(new URL("../", import.meta.url));
  mkdirSync(join(place, "code"));
  ["scripts/checks.ts", "scripts/checks", "scripts/wait.ts", "package.json"].forEach((path) => cpSync(join(root, path), join(place, "code", path), { recursive: true }));
  const fake = (name: string, script: string) => {
    writeFileSync(join(place, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(place, name), 0o755);
  };
  const start = (...words: readonly string[]) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(place, "code/scripts/checks.ts"), ...words], { encoding: "utf8", env: { ...process.env, PATH: `${place}${delimiter}${process.env["PATH"]}` } });
    return [status, `${stdout}${stderr}`.trim()];
  };
  fake("git", `[ "$5" = 'HEAD^{commit}' ] && echo ${commit}`);
  fake("gh", `case "$*" in *commit=${commit}*) ${gitHubSays([suite("SUCCESS", "SUCCESS")])}\n;; *) exit 1 ;; esac`);
  assert.deepEqual(start(), [0, `passed: every check of aaaaaaaa. ${run.url}`]);
  assert.equal(start(commit)[0], 0);
  assert.deepEqual(start("maple"), [2, "error: maple isn't a commit of this folder. A commit that is only on GitHub needs its 40 characters"]);
  assert.match(String(start("--help")[1]), /^error: Use: npm run checks/);
  const jobs = (conclusion: string, log: string) => `case "$*" in *graphql*) ${gitHubSays([suite(conclusion, "FAILURE")])}\n;; *jobs*) ${say({ jobs: [job(1, "types", conclusion.toLowerCase())] })}\n;; *annotations*) exit 1 ;; *) cat <<'E'\n${log}\nE\n;; esac`;
  fake("gh", jobs("FAILURE", lintLog));
  const [code, text] = start();
  assert.equal(code, 1);
  assert.match(String(text), /server\/a\.ts:4:1 › lint\n {3}maple\n/);
  fake("gh", jobs("CANCELLED", line("##[error]The operation was canceled.")));
  assert.equal(start()[0], 4);
  fake("gh", "echo 'gh auth login' >&2; exit 4");
  assert.deepEqual(start(), [2, "error: gh auth login"]);
});
