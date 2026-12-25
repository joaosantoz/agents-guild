import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { broken, requestOf } from "./proof/request.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const mostCharacters = 60_000;
const usage = 'Use: npm run proof -- rules LIST.json, or npm run proof -- repeat tests/state.test.ts "name of the test" 20';

function read(program: string, ...words: readonly string[]): string {
  return execFileSync(program, words, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

function textOf([mode, ...words]: readonly string[]): string {
  const [first = "", name = "", times = ""] = words;
  if (mode === "rules" && words.length === 1) return JSON.stringify(JSON.parse(readFileSync(first, "utf8")));
  if (mode === "repeat" && words.length === 3) return JSON.stringify({ repeat: { test: first, name, times: Number(times) } });
  throw new Error(usage);
}

function pushedBranch(): string {
  const branch = read("git", "branch", "--show-current").trim();
  if (branch === "") throw new Error("This folder isn't on a branch");
  if (read("git", "status", "--porcelain", "--untracked-files=no") !== "") throw new Error("Commit and push your changes first: GitHub runs what was pushed");
  const [pushed] = read("git", "ls-remote", "origin", `refs/heads/${branch}`).split("\t");
  if (pushed !== read("git", "rev-parse", "HEAD").trim()) throw new Error(`Push ${branch} first: GitHub doesn't have your last commit`);
  return branch;
}

function main(): number {
  const text = textOf(process.argv.slice(2));
  const request = requestOf(text);
  if ("rules" in request) request.rules.forEach((rule) => void broken(readFileSync(`${root}${rule.file}`, "utf8"), rule));
  if (text.length > mostCharacters) throw new Error(`The list has more than ${mostCharacters} characters: send it in parts`);
  const started = read("gh", "workflow", "run", "proof.yml", "--ref", pushedBranch(), "--raw-field", `request=${text}`);
  const [address = "", run = ""] = /https:\/\/\S+\/actions\/runs\/(\d+)/.exec(started) ?? [];
  if (run === "") throw new Error("It started, but gh didn't say which run it is. Look at the page Actions of the repository");
  const { status } = spawnSync("gh", ["run", "watch", run, "--exit-status", "--interval", "10"], { cwd: root, stdio: "ignore" });
  const lines = [...read("gh", "run", "view", run, "--log").matchAll(/^.*?Z proof: (.*)$/gm)].map(([, line]) => line);
  console.log([...(lines.length > 0 ? lines : ["failed: the run ended without an answer"]), address].join("\n"));
  return status === 0 && lines.length > 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  const { message, stderr } = error as Error & { stderr?: string };
  console.error(`failed: ${stderr?.trim() || message}`);
  process.exitCode = 2;
}
