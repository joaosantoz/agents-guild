import type { ModelOption, Models, QuestionAnswer } from "../../core/ports/models.ts";
import { fieldsOf, parsed } from "../lines/fields.ts";
import { inEmptyFolder, longestQuestion, outputOf, wordsIn } from "../lines/one-answer.ts";

const refusals = [400, 403, 404];
const efforts = ["low", "medium", "high", "xhigh", "max"];

// Full names: an alias would hide that Claude Code answered with another model of the same family.
export const claudeModels: readonly ModelOption[] = ["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].map((model) => ({ model, efforts, defaultEffort: "medium" }));

const question = (model: string): readonly string[] => ["-p", "--output-format", "json", "--no-session-persistence", "--safe-mode", "--tools", "", "--system-prompt", "Answer ok.", "--model", model, "--effort", "low", "ok"];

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

export function createClaudeModels(command: readonly string[], environment: NodeJS.ProcessEnv, timeLimit = longestQuestion): Models {
  return {
    options: claudeModels,
    ask: ({ model }) =>
      inEmptyFolder(async (folder) => {
        const output = await outputOf([...command, ...question(model)], folder, environment, timeLimit);
        return output === null ? { kind: "failed", reason: "noAnswer", words: null } : answerIn(output, model);
      }),
  };
}
