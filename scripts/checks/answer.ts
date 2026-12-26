import type { FailedJob, Jobs } from "./jobs.ts";
import type { Failure } from "./log.ts";
import type { Outcome, Run, State } from "./outcome.ts";

export type Answer = { readonly code: number; readonly text: string };

const longestReason = 800;
const mostFailures = 10;
const longestAnswer = 6000;

const short = (commit: string) => commit.slice(0, 8);
const indented = (text: string) => text.split("\n").map((line) => `   ${line}`.trimEnd()).join("\n");

function cut(text: string): string {
  if (text.length <= longestReason) return text;
  return `${text.slice(0, longestReason)}\n[cut: ${text.length - longestReason} more characters in the log]`;
}

type Shown = { readonly what: string; readonly reason: string; readonly jobs: readonly string[]; readonly url: string | null };

// Numbers, such as times and ports, and the names of temporary folders change between two runs of the same failure.
const keyOf = ({ what, reason }: Omit<Shown, "jobs">) => JSON.stringify([what, reason.replace(/\/tmp\/\S+/g, "").replace(/\d+/g, "")]);

function together(failures: readonly Shown[]): readonly Shown[] {
  const shown = new Map<string, Shown>();
  failures.forEach((failure) => {
    const known = shown.get(keyOf(failure));
    shown.set(keyOf(failure), { ...(known ?? failure), jobs: [...new Set([...(known?.jobs ?? []), ...failure.jobs])].toSorted() });
  });
  return [...shown.values()];
}

const shownOf = ({ name, failures }: FailedJob): readonly Shown[] => failures.map(({ where, name: test, reason }: Failure) => ({ what: `${where} › ${test}`, reason, jobs: [name], url: null }));
const unreadOf = ({ name, url, unread }: FailedJob): readonly Shown[] => (unread === null ? [] : [{ what: "This command can't tell which test or rule failed. The end of the log:", reason: unread, jobs: [name], url }]);
const textOf = ({ what, reason, jobs, url }: Shown) => `${what}\n${indented(cut(reason))}\n   in ${jobs.join("; ")}${url ? `\n   ${url}` : ""}`;

export function answerOfFailed(commit: string, run: Run, { count, failed, notEnded }: Jobs): Answer {
  const failures = [...together(failed.flatMap(shownOf)), ...together(failed.flatMap(unreadOf))];
  const parts = failures.map(textOf);
  const lengths = parts.map((_, index) => parts.slice(0, index + 1).join("\n\n").length);
  const fits = (_: unknown, index: number) => index === 0 || (index < mostFailures && (lengths[index] ?? 0) <= longestAnswer);
  const shown = parts.filter(fits);
  const more = parts.length - shown.length;
  const named = new Set(failures.filter(fits).flatMap(({ jobs }) => jobs));
  const others = failed.map(({ name }) => name).filter((name) => !named.has(name));
  const text = [
    `failed: ${failed.length} of ${count} jobs, commit ${short(commit)}`,
    ...shown.map((part) => `\n${part}`),
    ...(more > 0 ? [`\n${more} more ${more === 1 ? "failure" : "failures"} in the log`] : []),
    ...(others.length > 0 ? [`Also failed: ${others.join("; ")}`] : []),
    ...(notEnded.length > 0 ? [`\nDidn't end: ${notEnded.join("; ")}`] : []),
    `\nWhole log: ${run.url}`,
  ];
  return { code: 1, text: text.join("\n") };
}

function wordsOf(state: State, hasPullRequest: boolean): string {
  if (state === "silent") return "GitHub didn't answer for 5 minutes";
  if (state === "running") return "the checks didn't end in about an hour";
  return hasPullRequest ? "the checks didn't start in 15 minutes" : "the checks didn't start in 15 minutes, and this commit isn't in an open pull request";
}

export function answerOfOthers(commit: string, outcome: Exclude<Outcome, { readonly kind: "failed" }>): Answer {
  const at = short(commit);
  if (outcome.kind === "passed") return { code: 0, text: `passed: every check of ${at}. ${outcome.run.url}` };
  if (outcome.kind === "cancelled") return { code: 4, text: `cancelled: the checks of ${at} were stopped before the end. ${outcome.run.url}` };
  if (outcome.kind === "replaced") return { code: 5, text: `replaced: the pull request #${outcome.by.number} has a newer push, ${short(outcome.by.commit)}, so ${at} isn't its last commit` };
  if (outcome.kind === "conflict") return { code: 6, text: `conflict: the pull request #${outcome.pullRequest.number} conflicts with its base, and GitHub doesn't start the checks of ${at} until it is solved` };
  if (outcome.state === "absent") return { code: 7, text: `not on GitHub: push ${at} first` };
  return { code: 3, text: `not known: ${wordsOf(outcome.state, outcome.hasPullRequest)}. Commit ${at}` };
}
