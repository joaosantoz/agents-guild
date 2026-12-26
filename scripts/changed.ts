import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { answerOf, type Part, problemsOf, worstOf } from "./changed/answer.ts";
import { type Choice, choose, isTest, rulesFor } from "./changed/choice.ts";
import { runTests } from "./changed/tests.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = ".local/changed.txt";
const lastLines = 15;

const git = (...words: readonly string[]) => execFileSync("git", words, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const pathsOf = (text: string) => text.split("\0").filter(Boolean);
const isFile = (path: string) => lstatSync(`${root}${path}`, { throwIfNoEntry: false })?.isFile() ?? false;

const isRead = (path: string) => /^(?:contract|development|scripts|server|tests|web)\/.*\.(?:ts|vue)$/.test(path);

const addedFiles = () => pathsOf(git("ls-files", "-z", "--others", "--exclude-standard"));

function changedFiles(): readonly string[] {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  return [...new Set([...pathsOf(git("diff", "-z", "--name-only", "--no-renames", base)), ...addedFiles()])];
}

function chosen(changed: readonly string[]): Choice {
  const files = [...new Set([...pathsOf(git("ls-files", "-z")), ...addedFiles()])].filter(isFile);
  return choose(changed, new Map(files.map((path) => [path, isRead(path) ? readFileSync(`${root}${path}`, "utf8") : ""])));
}

function named(paths: readonly string[]): Choice {
  const wrong = paths.filter((path) => !isTest(path) || !isFile(path));
  if (wrong.length > 0) throw new Error(`These aren't test files, such as tests/state.test.ts: ${wrong.map((path) => JSON.stringify(path)).join(", ")}`);
  return { tests: [...new Set(paths)], leftToGitHub: 0, unreached: [] };
}

function choice(): Choice & { readonly rules: readonly string[] } {
  const paths = process.argv.slice(2);
  const changed = changedFiles();
  const own = paths.length > 0 ? named(paths) : chosen(changed);
  const rules = rulesFor(changed);
  const missing = rules.filter((path) => !isFile(path));
  if (missing.length > 0) throw new Error(`These tests of the rules of the repository don't exist: ${missing.join(", ")}. Correct their names in scripts/changed/choice.ts`);
  return { ...own, rules };
}

async function main(): Promise<number> {
  const { tests: chosenFiles, rules, ...rest } = choice();
  const { scripts } = JSON.parse(readFileSync(`${root}package.json`, "utf8"));
  if (!existsSync(`${root}node_modules/.bin`)) throw new Error("The packages aren't installed. Run npm ci");
  mkdirSync(`${root}.local`, { recursive: true });
  const whole = createWriteStream(`${root}${output}`);
  const stop = new AbortController();
  (["SIGINT", "SIGTERM", "SIGHUP"] as const).forEach((name) => process.once(name, () => stop.abort()));
  const environment = { ...process.env, PATH: `${root}node_modules/.bin:${process.env.PATH}` };

  const run = (words: string) =>
    new Promise<{ code: number; text: string }>((resolve) => {
      const [program = "", ...options] = words.split(" ");
      const child = spawn(program, options, { cwd: root, env: environment, signal: stop.signal, stdio: ["ignore", "pipe", "pipe"] });
      let text = "";
      [child.stdout, child.stderr].forEach((stream) => stream.setEncoding("utf8").on("data", (data) => void (text += data)));
      child.on("error", (error) => void (text += `${error.message}\n`));
      child.on("close", (code) => {
        whole.write(`$ ${words}\n${text}\n`);
        resolve({ code: code === null || code < 0 ? 1 : code, text });
      });
    });

  // A type error of the server doesn't hide the ones of the page, so the second command runs also when the first one fails.
  const part = async (name: string, commands: readonly string[], start: RegExp): Promise<Part> => {
    const ended: { code: number; text: string }[] = [];
    for (const words of commands) ended.push(await run(words));
    const problems = ended.filter(({ code }) => code !== 0).flatMap(({ code, text }) => {
      const found = problemsOf(text, start);
      return found.length > 0 ? found : [text.trim().split("\n").slice(-lastLines).join("\n") || `ended with the code ${code}`];
    });
    return { name, code: Math.max(...ended.map(({ code }) => code)), problems };
  };

  const built = part("build", [scripts.build], /^(?!)/);
  const [types, lint, build, tests] = await Promise.all([
    part("types", scripts.types.split(" && ").map((words: string) => `${words} --pretty false`), /^\S.*\(\d+,\d+\): error |^error /),
    part("lint", [`${scripts.lint} --format=unix`], /^\S.*:\d+:\d+: /),
    built,
    built.then(() => runTests(root, { chosen: chosenFiles, rules, isUntested: rest.isUntested ?? false }, whole, stop.signal)),
  ]);
  const parts = [types, lint, build, tests];
  whole.end();
  await finished(whole);
  console.log(answerOf([types, lint, build], tests, rest, output));
  return worstOf(parts);
}

process.exitCode = await main().catch((error: Error) => {
  console.error(`failed: ${error.message}`);
  return 2;
});
