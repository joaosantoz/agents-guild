import type { Repeat, Rule } from "./request.ts";

export type Ran = { readonly passed: number; readonly failed: number; readonly skipped: number; readonly problem: string | null };
export type Verdict = { readonly rule: Rule; readonly state: "noticed" | "unnoticed" | "error"; readonly reason: string };
export type Answer = { readonly passes: boolean; readonly lines: readonly string[] };

const longest = 200;

export function brief(text: string): string {
  const line = text.trim().replaceAll(/\s+/g, " ");
  return line.length > longest ? `${line.slice(0, longest)} [cut]` : line;
}

export function problemBefore({ passed, failed, skipped, problem }: Ran): string | null {
  if (problem !== null) return `the test file fails without the change: ${problem}`;
  if (failed > 0) return "the test already fails without the change";
  if (passed > 0) return null;
  return skipped > 0 ? "the test is skipped on GitHub" : "no test has this name";
}

export function verdictOf(rule: Rule, { passed, failed, problem }: Ran): Verdict {
  if (failed > 0) return { rule, state: "noticed", reason: "" };
  if (problem !== null) return { rule, state: "error", reason: `the test didn't run with the change: ${problem}` };
  if (passed === 0) return { rule, state: "error", reason: "the test didn't run with the change" };
  return { rule, state: "unnoticed", reason: "" };
}

export function answerOfRules(verdicts: readonly Verdict[]): Answer {
  const placed = verdicts.map((verdict, index) => ({ ...verdict, place: `${index + 1}. ${verdict.rule.file}: ${brief(verdict.rule.old)}` }));
  const unnoticed = placed.filter(({ state }) => state === "unnoticed");
  const errors = placed.filter(({ state }) => state === "error");
  return {
    passes: unnoticed.length + errors.length === 0,
    lines: [
      `${verdicts.length} rules: ${verdicts.length - unnoticed.length - errors.length} noticed, ${unnoticed.length} not noticed, ${errors.length} with an error`,
      ...unnoticed.map(({ place, rule }) => `not noticed: ${place} (${brief(rule.name)})`),
      ...errors.map(({ place, reason }) => `error: ${place}: ${brief(reason)}`),
    ],
  };
}

export function answerOfRepeat({ name, times }: Repeat, runs: readonly Ran[]): Answer {
  const errors = runs.flatMap((run) => (run.failed === 0 ? (problemBefore(run) ?? []) : []));
  const failed = runs.filter((run) => run.failed > 0).length;
  const missing = times - runs.length;
  return {
    passes: failed + errors.length + missing === 0,
    lines: [
      `${brief(name)}: ${failed} of ${times} failed`,
      ...(errors.length > 0 ? [`error: ${errors.length} didn't run: ${brief(errors[0] ?? "")}`] : []),
      ...(missing > 0 ? [`error: ${missing} left no result`] : []),
    ],
  };
}
