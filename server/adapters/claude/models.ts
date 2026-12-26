import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelOption, Models, QuestionAnswer } from "../../core/ports/models.ts";
import { fieldsOf, parsed, textOf } from "../lines/fields.ts";

const longestQuestion = 30_000;
const longestWords = 200;
const mostOutput = 1024 * 1024;
const refusals = [400, 403, 404];
const efforts = ["low", "medium", "high", "xhigh", "max"];

// Full names: an alias would hide that Claude Code answered with another model of the same family.
export const claudeModels: readonly ModelOption[] = ["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].map((model) => ({ model, efforts, defaultEffort: "medium" }));

const question = (model: string): readonly string[] => ["-p", "--output-format", "json", "--no-session-persistence", "--safe-mode", "--tools", "", "--system-prompt", "Answer ok.", "--model", model, "--effort", "low", "ok"];

function wordsIn(value: unknown): string | null {
  const line = (textOf(value) ?? "").replace(/[\s\p{C}]+/gu, " ").trim();
  return [...line].slice(0, longestWords).join("") || null;
}

export function answerIn(output: string, model: string): QuestionAnswer {
  const { type, is_error: isError, api_error_status: status, modelUsage, result } = parsed(output);
  if (type !== "result" || typeof isError !== "boolean") return { kind: "failed", reason: "agentError", words: null };
  if (isError) {
    const words = wordsIn(result);
    if (typeof status === "number" && refusals.includes(status)) return { kind: "refused", words };
    return { kind: "failed", reason: status === 429 ? "limitReached" : "agentError", words };
  }
  const models = Object.keys(fieldsOf(modelUsage));
  return models.length === 1 && models[0] === model ? { kind: "accepted" } : { kind: "refused", words: null };
}

function run(command: readonly string[], folder: string, environment: NodeJS.ProcessEnv, timeLimit: number): Promise<string | null> {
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

export function createClaudeModels(command: readonly string[], environment: NodeJS.ProcessEnv, timeLimit = longestQuestion): Models {
  return {
    options: claudeModels,
    ask: async ({ model }) => {
      const folder = await mkdtemp(join(tmpdir(), "agents-guild-question-"));
      try {
        const output = await run([...command, ...question(model)], folder, environment, timeLimit);
        return output === null ? { kind: "failed", reason: "noAnswer", words: null } : answerIn(output, model);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  };
}
