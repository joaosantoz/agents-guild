import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { parse } from "vue/compiler-sfc";
import { brief, type Ran } from "./answer.ts";
import type { Repeat } from "./request.ts";

type Ended = { readonly name: string; readonly file?: string | undefined; readonly skip?: string | boolean | undefined };
type Spec = { readonly title: string; readonly tests: readonly { readonly results: readonly { readonly status: string }[] }[] };
type Suite = { readonly specs?: readonly Spec[]; readonly suites?: readonly Suite[] };

const longestTest = 20_000;
const longestRun = 45_000;
const longestEnd = 5_000;
const longestPageRun = 600_000;
const pattern = (name: string) => `(^| )${name.replaceAll(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)}$`;

const errorIn = (text: string) => text.split("\n").find((line) => /^\w*Error\b/.test(line));

// Node reads the types, and its check of a file finds the mistakes that this reading accepts, such as a name declared twice.
function problemInScript(script: string): string | null {
  try {
    const { status, stderr } = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: stripTypeScriptTypes(script), encoding: "utf8" });
    return status === 0 ? null : (errorIn(stderr) ?? "it can't be read");
  } catch (error) {
    return (error as Error).message;
  }
}

// The test may load the file in another process, where a mistake in the code looks like a failure of the test.
export function problemInCode(path: string, text: string): string | null {
  if (/\.[cm]?[jt]s$/.test(path)) return problemInScript(text);
  if (!path.endsWith(".vue")) return null;
  const { errors, descriptor } = parse(text);
  const scripts = [descriptor.script, descriptor.scriptSetup].flatMap((block) => (block ? [block.content] : []));
  return errors[0]?.message ?? scripts.map(problemInScript).find((problem) => problem !== null) ?? null;
}

export async function runTest(folder: string, test: string, name: string, longest = longestRun): Promise<Ran> {
  const file = join(folder, test);
  const ended: { readonly passed: boolean; readonly test: Ended }[] = [];
  const errors: string[] = [];
  const stop = new AbortController();
  const stream = run({ cwd: folder, files: [file], testNamePatterns: [new RegExp(pattern(name))], timeout: longestTest, execArgv: ["--test-force-exit"], signal: stop.signal });
  stream.on("test:pass", (each) => void ended.push({ passed: true, test: each }));
  stream.on("test:fail", (each) => void ended.push({ passed: false, test: each }));
  stream.on("test:stderr", ({ message }) => void errors.push(message));
  const reading = (async () => {
    for await (const _ of stream);
    return true;
  })();
  const hasEnded = await Promise.race([reading, wait(longest, false, { ref: false })]);
  if (!hasEnded) {
    stop.abort();
    await Promise.race([reading, wait(longestEnd)]);
  }
  const named = ended.filter((each) => each.test.name === name);
  const isSkipped = ({ test: { skip } }: (typeof ended)[number]) => skip !== undefined && skip !== false;
  const failedFile = ended.find((each) => !each.passed && each.test.name === each.test.file);
  const problem = failedFile ? brief(errorIn(errors.join("")) ?? "the file ended with an error") : null;
  return {
    passed: named.filter((each) => each.passed && !isSkipped(each)).length,
    failed: named.filter((each) => !each.passed).length,
    skipped: named.filter(isSkipped).length,
    problem: hasEnded ? problem : `it didn't end in ${longest / 1000} seconds`,
  };
}

const specsOf = ({ specs = [], suites = [] }: Suite): readonly Spec[] => [...specs, ...suites.flatMap(specsOf)];

export function runsOfReport(report: Suite, name: string): readonly Ran[] {
  const results = specsOf(report).filter(({ title }) => title === name).flatMap(({ tests }) => tests.flatMap((each) => each.results));
  return results.map(({ status }) => ({ passed: status === "passed" ? 1 : 0, failed: ["passed", "skipped"].includes(status) ? 0 : 1, skipped: status === "skipped" ? 1 : 0, problem: null }));
}

export async function runPageTest(folder: string, { test, name, times }: Repeat): Promise<readonly Ran[]> {
  const place = mkdtempSync(join(tmpdir(), "agents-guild-report-"));
  const report = join(place, "report.json");
  const words = ["playwright", "test", test.replace("page-tests/", ""), "--grep", pattern(name), "--repeat-each", String(times), "--reporter", "json", "--trace", "off"];
  await new Promise<void>((resolve) => void execFile("npx", words, { cwd: join(folder, "page-tests"), env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: report }, timeout: longestPageRun }, () => resolve()));
  try {
    return runsOfReport(JSON.parse(readFileSync(report, "utf8")), name);
  } finally {
    rmSync(place, { recursive: true });
  }
}
