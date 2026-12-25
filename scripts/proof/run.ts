import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Answer, answerOfRepeat, answerOfRules, problemBefore, type Ran, type Verdict, verdictOf } from "./answer.ts";
import { broken, isPageTest, type Repeat, type Request, requestOf, type Rule } from "./request.ts";
import { problemInCode, runPageTest, runTest } from "./runs.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const lastStart = Date.now() + 600_000;

async function inTurns<Item, Result>(items: readonly Item[], work: (item: Item) => Promise<Result>): Promise<readonly Result[]> {
  const results: Result[] = [];
  const waiting = [...items.entries()];
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) results[next[0]] = await work(next[1]);
  };
  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  return results;
}

async function inCopy<Result>(work: (folder: string) => Promise<Result>): Promise<Result> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-proof-")));
  try {
    const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
    files.forEach((file) => cpSync(join(root, file), join(folder, file)));
    if (existsSync(join(root, "dist"))) cpSync(join(root, "dist"), join(folder, "dist"), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
    return await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const keyOf = ({ test, name }: Rule) => JSON.stringify([test, name]);

async function prove(rule: Rule, before: Ran | undefined): Promise<Verdict> {
  if (Date.now() > lastStart) return { rule, state: "error", reason: "there was no time left to run it" };
  const problem = before ? problemBefore(before) : "the test didn't run without the change";
  if (problem !== null) return { rule, state: "error", reason: problem };
  return inCopy(async (folder) => {
    const file = join(folder, rule.file);
    try {
      const changed = broken(readFileSync(file, "utf8"), rule);
      const mistake = problemInCode(rule.file, changed);
      if (mistake !== null) return { rule, state: "error", reason: `the changed file isn't valid code: ${mistake}` };
      writeFileSync(file, changed);
    } catch (error) {
      return { rule, state: "error", reason: (error as Error).message };
    }
    return verdictOf(rule, await runTest(folder, rule.test, rule.name));
  });
}

async function answerRules(rules: readonly Rule[]): Promise<Answer> {
  const tests = [...new Map(rules.map((rule) => [keyOf(rule), rule])).values()];
  const before = new Map(await inTurns(tests, async (rule) => [keyOf(rule), await runTest(root, rule.test, rule.name)] as const));
  return answerOfRules(await inTurns(rules, (rule) => prove(rule, before.get(keyOf(rule)))));
}

async function answerRepeat(repeat: Repeat): Promise<Answer> {
  if (isPageTest(repeat.test)) return answerOfRepeat(repeat, await runPageTest(root, repeat));
  const runs = await inTurns(Array.from({ length: repeat.times }), async () => (Date.now() > lastStart ? [] : [await runTest(root, repeat.test, repeat.name)]));
  return answerOfRepeat(repeat, runs.flat());
}

const answer = (request: Request) => ("rules" in request ? answerRules(request.rules) : answerRepeat(request.repeat));

const { passes, lines } = await answer(requestOf(process.env.PROOF ?? ""));
lines.forEach((line) => console.log(`proof: ${line}`));
// A test can leave something open that would hold this process.
process.exit(passes ? 0 : 1);
