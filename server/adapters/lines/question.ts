import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { textOf } from "./fields.ts";

export const longestQuestion = 30_000;
const longestWords = 200;
const mostOutput = 1024 * 1024;

export function wordsIn(value: unknown): string | null {
  const line = (textOf(value) ?? "").replace(/[\s\p{C}]+/gu, " ").trim();
  return [...line].slice(0, longestWords).join("") || null;
}

export function run(command: readonly string[], folder: string, environment: NodeJS.ProcessEnv, timeLimit: number): Promise<string | null> {
  const [program = "", ...options] = command;
  return new Promise((resolve) => {
    // Without a free descriptor, Node gives a child without its streams.
    const child: ChildProcess = spawn(program, options, { cwd: folder, env: environment, stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    let isLate = false;
    const timer = setTimeout(() => {
      isLate = true;
      child.kill("SIGKILL");
      child.stdout?.destroy();
    }, timeLimit);
    child.stdout?.setEncoding("utf8").on("data", (part: string) => {
      if (output.length < mostOutput) output += part;
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve("");
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(isLate ? null : output);
    });
  });
}

// The folder is empty, so no file of a bot is read.
export async function inEmptyFolder<Value>(use: (folder: string) => Promise<Value>): Promise<Value> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "agents-guild-question-")));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// Null when the program didn't end in time.
export const outputOf = (command: readonly string[], environment: NodeJS.ProcessEnv, timeLimit: number): Promise<string | null> => inEmptyFolder((folder) => run(command, folder, environment, timeLimit));
