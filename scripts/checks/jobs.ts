import { type Failure, failedStep, failuresOf, endOf, linesOf } from "./log.ts";
import type { Reading, Run } from "./outcome.ts";

type Job = { readonly id: number; readonly name: string; readonly conclusion: string | null; readonly html_url: string };
type Annotation = { readonly title: string | null; readonly message: string };

export type FailedJob = { readonly name: string; readonly url: string; readonly failures: readonly Failure[]; readonly unread: string | null };
export type Jobs = { readonly count: number; readonly failed: readonly FailedJob[]; readonly notEnded: readonly string[] };

const timesOfLog = 3;
const betweenLogs = 5000;
const tooSlow = "exceeded the maximum execution time";

// GitHub can take a moment to give the log of a job that just ended.
async function logOf({ read, wait }: Reading, job: Job): Promise<string | null> {
  for (let time = 1; time <= timesOfLog; time += 1) {
    try {
      const log = read("run", "view", "--job", String(job.id), "--log");
      if (log.trim() !== "") return log;
    } catch {
      // It counts as an empty log.
    }
    if (time < timesOfLog) await wait(betweenLogs);
  }
  return null;
}

// The log of the lint doesn't have the name of the rule. The notes that GitHub made from it do.
function withRules(read: Reading["read"], job: Job, failures: readonly Failure[]): readonly Failure[] {
  if (!failures.some(({ name }) => name === "lint")) return failures;
  try {
    const notes = JSON.parse(read("api", `repos/{owner}/{repo}/check-runs/${job.id}/annotations?per_page=100`)) as readonly Annotation[];
    const rules = new Map(notes.map(({ message, title }) => [message, title]));
    return failures.map((failure) => ({ ...failure, name: rules.get(`${failure.where}: ${failure.reason}`) || failure.name }));
  } catch {
    return failures;
  }
}

async function failedJob(reading: Reading, job: Job): Promise<FailedJob | null> {
  const log = await logOf(reading, job);
  const lines = log === null ? [] : linesOf(log);
  if (job.conclusion === "cancelled" && !lines.some((line) => line.startsWith("##[error]") && line.includes(tooSlow))) return null;
  const step = failedStep(lines);
  const failures = withRules(reading.read, job, failuresOf(step));
  return { name: job.name, url: job.html_url, failures, unread: failures.length > 0 ? null : endOf(step) || "GitHub didn't give its log" };
}

export async function jobsOf(run: Run, reading: Reading): Promise<Jobs> {
  const { jobs } = JSON.parse(reading.read("api", `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`)) as { jobs: readonly Job[] };
  const parts = jobs.filter(({ name }) => name !== "all");
  const failed: FailedJob[] = [];
  const notEnded: string[] = [];
  for (const job of parts.filter(({ conclusion }) => conclusion !== "success")) {
    const found = job.conclusion === "skipped" ? null : await failedJob(reading, job);
    if (found) failed.push(found);
    else notEnded.push(job.name);
  }
  return { count: parts.length, failed, notEnded };
}
