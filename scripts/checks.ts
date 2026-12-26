import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type Answer, answerOfFailed, answerOfOthers } from "./checks/answer.ts";
import { jobsOf } from "./checks/jobs.ts";
import { outcomeFor, type Reading } from "./checks/outcome.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

function run(program: string, ...words: readonly string[]): string {
  return execFileSync(program, words, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
}

function commitOf([given = "HEAD", ...more]: readonly string[]): string {
  if (more.length > 0 || given.startsWith("-")) throw new Error("Use: npm run checks, or npm run checks -- COMMIT");
  try {
    return run("git", "rev-parse", "--verify", "--quiet", "--end-of-options", `${given}^{commit}`).trim();
  } catch {
    if (/^[0-9a-f]{40}$/.test(given)) return given;
    throw new Error(`${given} isn't a commit of this folder. A commit that is only on GitHub needs its 40 characters`);
  }
}

async function main(): Promise<Answer> {
  const commit = commitOf(process.argv.slice(2));
  const reading: Reading = { read: (...words) => run("gh", ...words), wait };
  const outcome = await outcomeFor(commit, reading);
  if (outcome.kind !== "failed" && outcome.kind !== "cancelled") return answerOfOthers(commit, outcome);
  const jobs = await jobsOf(outcome.run, reading).catch((error: unknown) => {
    console.error(`The checks of ${commit.slice(0, 8)} didn't pass, but GitHub didn't say which job: ${outcome.run.url}`);
    throw error;
  });
  // A job that takes too long appears as cancelled.
  return outcome.kind === "cancelled" && jobs.failed.length === 0 ? answerOfOthers(commit, outcome) : answerOfFailed(commit, outcome.run, jobs);
}

try {
  const { code, text } = await main();
  console.log(text);
  process.exitCode = code;
} catch (error) {
  const { message, stderr } = error as Error & { stderr?: string };
  console.error(`error: ${stderr?.trim() || message}`);
  process.exitCode = 2;
}
