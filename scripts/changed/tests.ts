import { relative } from "node:path";
import type { Writable } from "node:stream";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { stripVTControlCharacters } from "node:util";
import type { Tests } from "./answer.ts";

type Ended = {
  readonly name: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly skip?: string | boolean | undefined;
  readonly todo?: string | boolean | undefined;
  readonly details: { readonly type?: string | undefined; readonly error?: unknown };
};

const longestTest = 20_000;
const isReal = (name: string) => name.startsWith("real ");

function causeOf(error: unknown): { readonly message: string; readonly stack: string; readonly kind: string } {
  const { message = "", failureType = "", cause } = (error ?? {}) as { message?: string; failureType?: string; cause?: unknown };
  const { message: own = message, stack = "" } = (cause ?? {}) as { message?: string; stack?: string };
  return { message: stripVTControlCharacters(own), stack, kind: failureType };
}

export function placeOf(root: string, file: string, line: number | undefined, stack: string): string {
  const at = stack.split("\n").find((each) => each.trimStart().startsWith("at ") && each.includes(file));
  const [, exact] = (at?.slice(at.indexOf(file) + file.length) ?? "").split(":");
  return `${relative(root, file)}:${exact ?? line ?? 1}`;
}

type Files = { readonly chosen: readonly string[]; readonly rules: readonly string[]; readonly isUntested: boolean };

export async function runTests(root: string, { chosen, rules, isUntested }: Files, whole: Writable, signal: AbortSignal): Promise<Tests> {
  const files = [...new Set([...chosen, ...rules])];
  process.env.AGENTS_GUILD_WITHOUT_REAL = "1";
  const ended: { readonly passed: boolean; readonly test: Ended }[] = [];
  const errors = new Map<string, string>();
  const stream = run({ cwd: root, files: files.map((file) => `${root}${file}`), concurrency: 1, timeout: longestTest, signal });
  stream.on("test:pass", (test) => void ended.push({ passed: true, test }));
  stream.on("test:fail", (test) => void ended.push({ passed: false, test }));
  stream.on("test:stderr", ({ file, message }) => void errors.set(file, `${errors.get(file) ?? ""}${message}`));
  for await (const text of stream.compose(spec)) whole.write(stripVTControlCharacters(String(text)));

  const isFile = ({ name, file }: Ended) => name === file;
  const tests = ended.filter(({ test }) => !isFile(test) && test.details.type !== "suite");
  const isSkipped = ({ test }: { readonly test: Ended }) => test.skip !== undefined && test.skip !== false;
  const ran = tests.filter((each) => !isSkipped(each));
  const failures = ended.filter(({ passed, test }) => !passed && !test.todo && causeOf(test.details.error).kind !== "subtestsFailed");
  const problems = failures.map(({ test }) => {
    const { message, stack } = causeOf(test.details.error);
    const file = test.file ?? "";
    if (isFile(test)) return `${relative(root, file)}\n${errors.get(file)?.trim() || message}`;
    return `${placeOf(root, file, test.line, stack)} ${test.name}\n${message}`;
  });
  const empty = files.filter((file) => !tests.some(({ test }) => test.file === `${root}${file}`) && !failures.some(({ test }) => test.file === `${root}${file}`));
  const ofTheChange = chosen.length === 0 ? ran : ran.filter(({ test }) => chosen.some((file) => test.file === `${root}${file}`));
  const all = [
    ...(isUntested ? ["No test was chosen. Name the files: npm run changed -- tests/state.test.ts"] : []),
    ...(signal.aborted ? ["Stopped before the end"] : []),
    ...problems,
    ...empty.map((file) => `${file} has no test`),
    ...(ofTheChange.length === 0 && problems.length + empty.length === 0 ? ["Every chosen test was skipped or left out, so nothing of the change was tested"] : []),
  ];
  const skipped = tests.filter(isSkipped);
  const real = skipped.filter(({ test }) => isReal(test.name)).length;
  return {
    name: "tests",
    code: all.length > 0 ? 1 : 0,
    problems: all,
    files: files.length,
    passed: ran.filter(({ passed }) => passed).length,
    failed: failures.length,
    skipped: skipped.length - real,
    real,
  };
}
