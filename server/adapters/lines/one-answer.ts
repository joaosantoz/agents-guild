import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { textOf } from "./fields.ts";

const longestWords = 200;
const mostOutput = 1024 * 1024;

export const longestQuestion = 30_000;

// What an agent said, in one short line for the page.
export function wordsIn(value: unknown): string | null {
  const line = (textOf(value) ?? "").replace(/[\s\p{C}]+/gu, " ").trim();
  return [...line].slice(0, longestWords).join("") || null;
}

export async function inEmptyFolder<Value>(use: (folder: string) => Promise<Value>): Promise<Value> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "agents-guild-question-")));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// What the command wrote, or null when it was still running at the limit of time.
export function outputOf([program = "", ...options]: readonly string[], folder: string, environment: NodeJS.ProcessEnv, timeLimit: number): Promise<string | null> {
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
