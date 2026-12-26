import type { Choice } from "./choice.ts";

export type Part = {
  readonly name: string;
  readonly code: number;
  readonly problems: readonly string[];
};

export type Tests = Part & {
  readonly files: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly real: number;
};

const longest = 800;
const mostProblems = 10;
const mostNames = 3;

export const count = (number: number, one: string, several = `${one}s`) => `${number} ${number === 1 ? one : several}`;

export function cut(text: string): string {
  if (text.length <= longest) return text;
  return `${text.slice(0, longest)}\n[cut: ${count(text.length - longest, "more character")} in the whole output]`;
}

export function problemsOf(output: string, start: RegExp): readonly string[] {
  const lines = output.split("\n");
  const starts = lines.flatMap((line, index) => (start.test(line) ? [index] : []));
  return starts.map((from, index) => {
    const rest = lines.slice(from + 1, starts[index + 1]);
    const end = rest.findIndex((line) => !/^\s+\S/.test(line));
    return [lines[from], ...rest.slice(0, end === -1 ? rest.length : end)].join("\n");
  });
}

function listed({ name, problems }: Part): readonly string[] {
  const more = problems.length - mostProblems;
  return [
    ...problems.slice(0, mostProblems).map((problem) => `\n${name}: ${cut(problem)}`),
    ...(more > 0 ? [`\n${name}: ${count(more, "more failure")} in the whole output`] : []),
  ];
}

const noTest = "No test of tests/ was chosen for this change. The tests of page-tests/ run on GitHub, in the job `page` of each pull request: push the branch and open one.";

export function answerOf(parts: readonly Part[], tests: Tests, { leftToGitHub, unreached, hasNoTestToRun }: Omit<Choice, "tests">, output: string): string {
  const all = [...parts, tests];
  const failed = all.filter(({ code }) => code !== 0);
  const names = unreached.slice(0, mostNames).join(", ");
  const others = unreached.length - mostNames;
  return [
    failed.length === 0 ? `passed: ${all.map(({ name }) => name).join(", ")}` : `failed: ${failed.map(({ name }) => name).join(", ")}`,
    `${count(tests.passed, "test")} passed, ${tests.failed} failed, ${tests.skipped} skipped, in ${count(tests.files, "file")}. ${count(tests.real, "real test")} left out.`,
    ...(hasNoTestToRun ? [noTest] : []),
    ...(leftToGitHub > 0 ? [`${count(leftToGitHub, "more test file")} left to GitHub.`] : []),
    ...(unreached.length > 0 ? [`No test imports ${names}${others > 0 ? ` and ${count(others, "more file")}` : ""}.`] : []),
    ...failed.flatMap(listed),
    ...(failed.length > 0 ? [""] : []),
    `Whole output: ${output}`,
  ].join("\n");
}

export const worstOf = (parts: readonly Part[]) => Math.max(...parts.map(({ code }) => code));
