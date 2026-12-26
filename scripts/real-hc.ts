import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";
import { isNeeded, isNeededWithClaude, kinds, problemsOf, type Test } from "./real-hc/rules.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

// The checkout of a pull request and a squashed merge both have what was before as their first parent.
const changed = () => execFileSync("git", ["diff", "-z", "--name-only", "--no-renames", "HEAD^1", "HEAD"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);

const countOf = (tests: readonly Test[], wanted: Test["result"]) => tests.filter(({ result }) => result === wanted).length;

async function testsIn(files: readonly string[], title: string, isShown: boolean): Promise<readonly Test[]> {
  const tests: Test[] = [];
  const stream = run({ cwd: root, files: files.map((file) => `${root}${file}`), concurrency: true, testNamePatterns: new RegExp(`^${title}`) });
  const keep = (result: Test["result"]) => ({ name, file = "", skip }: { readonly name: string; readonly file?: string | undefined; readonly skip?: string | boolean | undefined }) => {
    // The failure of a whole file has the path as its name.
    if (result === "failed" || name.startsWith(title)) tests.push({ file: relative(root, file), name, result: skip === undefined || skip === false ? result : "skipped" });
  };
  stream.on("test:pass", keep("passed"));
  stream.on("test:fail", keep("failed"));
  for await (const text of stream.compose(spec)) if (isShown) process.stdout.write(String(text));
  return tests;
}

async function runAll(kind: (typeof kinds)[keyof typeof kinds]): Promise<number> {
  const { title, leftOut } = kind;
  // A file whose tests are all left out may never end: tests/server.test.ts opens its server before them and closes it after them.
  const files = globSync("tests/*.test.ts", { cwd: root }).filter((file) => readFileSync(`${root}${file}`, "utf8").includes(title)).toSorted();
  // Without hc each of them is skipped, so this only gives their names.
  process.env.AGENTS_GUILD_WITHOUT_REAL = "1";
  const listed = await testsIn(files, title, false);
  delete process.env.AGENTS_GUILD_WITHOUT_REAL;
  const ran = await testsIn([...new Set(listed.map(({ file }) => file))], title, true);
  const problems = problemsOf(listed, ran, kind);
  const reasons = leftOut.map(({ name, reason }) => `left out on Linux, because ${reason}: ${name}`);
  console.log([...reasons, ...problems, `${countOf(ran, "passed")} of ${listed.length - countOf(listed, "failed")} tests with the ${title} passed`].join("\n"));
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[2] === "needed") {
  const paths = changed();
  console.log(`needed=${isNeeded(paths)}\nclaude=${isNeededWithClaude(paths)}`);
}
if (process.argv[2] === "run") process.exitCode = await runAll(process.argv[3] === "claude" ? kinds.claude : kinds.hc);
