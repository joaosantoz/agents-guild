import type { ModelAndEffort, ModelOption, Models, OptionsRead, QuestionAnswer } from "../../core/ports/models.ts";
import { parsed, textOf } from "../lines/fields.ts";
import { longestQuestion, outputOf, wordsIn } from "../lines/question.ts";

const longestList = 15_000;
const longestModel = 200;
const efforts = ["low", "medium", "high", "xhigh", "max"];
const nameForm = new RegExp(`^([\\w.][\\w.-]*)-(${efforts.join("|")})$`);
const refusal = /^invalid model selection|\bError (?:400|403|404)\b/;
const limit = /\bError 429\b/;

// Antigravity writes the effort at the end of the name, such as "gemini-4-hydrogen-low".
export function pairIn(name: unknown): ModelAndEffort | null {
  const text = textOf(name);
  if (!text || text.length > longestModel) return null;
  const [, model, effort] = nameForm.exec(text) ?? [];
  return model !== undefined && effort !== undefined ? { model, effort } : { model: text, effort: null };
}

// A model without an effort can't be chosen, so it isn't in the list.
export function optionsIn(output: string): readonly ModelOption[] {
  const pairs = output.split("\n").flatMap((line) => pairIn(line.split("\t")[0]?.trim()) ?? []);
  const offered = new Map<string, Set<string | null>>();
  pairs.filter(({ effort }) => effort !== null).forEach(({ model, effort }) => offered.set(model, (offered.get(model) ?? new Set()).add(effort)));
  return [...offered].map(([model, found]) => ({ model, efforts: efforts.filter((effort) => found.has(effort)), defaultEffort: null }));
}

export function answerIn(output: string): QuestionAnswer {
  const { status, error } = parsed(output);
  if (status === "SUCCESS") return { kind: "accepted" };
  const [reason, words] = [textOf(error) ?? "", wordsIn(error)];
  if (refusal.test(reason)) return { kind: "refused", words };
  return { kind: "failed", reason: limit.test(reason) ? "limitReached" : "agentError", words };
}

// The terminal opens with another model when the chosen one doesn't exist, and says nothing. "-p" refuses it.
const question = (model: string, effort: string): readonly string[] => ["--output-format", "json", "--model", model, "--effort", effort, "-p", "Answer ok."];

export function createAntigravityModels(command: readonly string[], environment: NodeJS.ProcessEnv, { answer = longestQuestion, list = longestList } = {}): Models {
  let options: readonly ModelOption[] | null = null;
  let reading: Promise<OptionsRead> | null = null;

  async function read(): Promise<OptionsRead> {
    const output = await outputOf([...command, "models"], environment, list);
    if (output === null) return { kind: "notRead", words: `It didn't answer in ${list / 1000} seconds.` };
    const found = optionsIn(output);
    if (!found.length) return { kind: "notRead", words: wordsIn(output) };
    options = found;
    return { kind: "read" };
  }

  return {
    get options() {
      return options;
    },
    readOptions: async () => {
      if (options) return { kind: "read" };
      reading ??= read().finally(() => (reading = null));
      return reading;
    },
    ask: async ({ model, effort }) => {
      const output = await outputOf([...command, ...question(model, effort)], environment, answer);
      return output === null ? { kind: "failed", reason: "noAnswer", words: null } : answerIn(output);
    },
  };
}
