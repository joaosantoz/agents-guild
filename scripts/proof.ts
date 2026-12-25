import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { follow } from "./proof/follow.ts";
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

async function main(): Promise<number> {
  const text = textOf(process.argv.slice(2));
  const request = requestOf(text);
  if ("rules" in request) request.rules.forEach((rule) => void broken(readFileSync(`${root}${rule.file}`, "utf8"), rule));
  if (text.length > mostCharacters) throw new Error(`The list has more than ${mostCharacters} characters: send it in parts`);
  const started = read("gh", "workflow", "run", "proof.yml", "--ref", pushedBranch(), "--raw-field", `request=${text}`);
  const [address = "", run = ""] = /https:\/\/\S+\/actions\/runs\/(\d+)/.exec(started) ?? [];
  if (run === "") throw new Error("It started, but gh didn't say which run it is. Look at the page Actions of the repository");
  const followed = await follow(run, { read: (...words) => read("gh", ...words), wait }).catch((error: unknown) => {
    console.error(`GitHub started the run, so don't ask for it again: ${address}`);
    throw error;
  });
  if (followed.kind === "notKnown") {
    console.log(`not known: GitHub started the run, but doesn't show it yet. Don't ask for it again. Look at it later: ${address}`);
    return 3;
  }
  const { passes, lines } = followed;
  console.log([...(lines.length > 0 ? lines : ["failed: the run ended without an answer"]), address].join("\n"));
  return passes ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  const { message, stderr } = error as Error & { stderr?: string };
  console.error(`failed: ${stderr?.trim() || message}`);
  process.exitCode = 2;
}
