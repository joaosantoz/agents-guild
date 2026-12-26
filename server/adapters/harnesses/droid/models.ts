import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { ChosenModel, ConversationChange, ModelAndEffort, ModelOption, Models, OptionsRead, QuestionAnswer } from "../../../core/ports/models.ts";
import { type Fields, fieldsOf, parsed, textOf } from "../../lines/fields.ts";
import { inEmptyFolder, longestQuestion, run, wordsIn } from "../../lines/question.ts";
import { type Reply, type Request, withProtocol } from "./protocol.ts";

const listIsGoodFor = 10 * 60_000;
const longestList = 20_000;
const longestChange = 30_000;
const longestReturn = 15_000;
const refusals = ["permission_denied", "invalid_request"];

// "Read" is the only tool, because Droid doesn't accept a list without any. Without --auto it can't write or run commands.
const question = (model: string): readonly string[] => ["exec", "--output-format", "json", "--only-tools", "Read", "--require-folder-trust", "--disable-builtin-skills", "--model", model, "ok"];

const settingsOption = "--settings";
const hasOwnSettings = (command: readonly string[]): boolean => command.some((word) => word === settingsOption || word.startsWith(`${settingsOption}=`));

export type ModelLimits = { readonly list: number; readonly question: number; readonly change: number; readonly goingBack: number };

const listOf = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map(fieldsOf) : []);

function optionIn({ modelId, ["_meta"]: meta }: Fields): readonly ModelOption[] {
  const id = textOf(modelId);
  const { supportedReasoningEfforts: efforts, defaultReasoningEffort } = fieldsOf(fieldsOf(meta).factory);
  if (!id || !Array.isArray(efforts)) return [];
  return [{ model: id, efforts: efforts.filter((effort) => typeof effort === "string"), defaultEffort: textOf(defaultReasoningEffort) }];
}

export function optionsIn(session: Fields): readonly ModelOption[] | null {
  const options = listOf(fieldsOf(session.models).availableModels).flatMap(optionIn);
  return options.length ? options : null;
}

function pairIn(reply: Reply): ModelAndEffort | null {
  if (reply.kind !== "result") return null;
  const valueOf = (id: string) => textOf(listOf(reply.result.configOptions).find((option) => option.id === id)?.currentValue);
  const model = valueOf("model");
  return model === null ? null : { model, effort: valueOf("reasoning_effort") };
}

// The other models that Droid has tell a real change of model from another way to write the same one. "auto" chooses one of them by itself.
export function answerIn(output: string, model: string, others: readonly ModelOption[]): QuestionAnswer {
  const { type, is_error: isError, error_code: code, result, usage } = parsed(output);
  if (type !== "result" || typeof isError !== "boolean") return { kind: "failed", reason: "agentError", words: null };
  if (isError) return typeof code === "string" && refusals.includes(code) ? { kind: "refused", words: wordsIn(result) } : { kind: "failed", reason: "agentError", words: wordsIn(result) };
  const answered = Object.keys(fieldsOf(fieldsOf(usage).by_model));
  const isAnother = model !== "auto" && answered.some((name) => name !== model && others.some((other) => other.model === name));
  return answered.length && !isAnother ? { kind: "accepted" } : { kind: "refused", words: null };
}

const failed = (words: string | null): ConversationChange => ({ kind: "failed", reason: "agentError", words });

const isSame = (one: ModelAndEffort | null, other: ModelAndEffort): boolean => one?.model === other.model && one.effort === other.effort;

// Another model can bring another effort, so the model goes first.
async function setIn(request: Request, sessionId: string, present: ModelAndEffort, to: ModelAndEffort): Promise<{ readonly now: ModelAndEffort | null; readonly words: string | null }> {
  const set = (configId: string, value: string | null) => request("session/set_config_option", { sessionId, configId, value });
  const model: Reply | null = present.model === to.model ? null : await set("model", to.model);
  const now = model ? pairIn(model) : present;
  if (now === null || now.effort === to.effort) return { now, words: model?.kind === "refused" ? wordsIn(model.words) : null };
  const effort = await set("reasoning_effort", to.effort);
  return { now: pairIn(effort), words: effort.kind === "refused" ? wordsIn(effort.words) : null };
}

// For a new conversation, which has no place to keep the model before its first message.
export function createModelFiles(folder: string): (choice: ChosenModel) => readonly string[] {
  return ({ model, effort }) => {
    const text = JSON.stringify({ sessionDefaultSettings: { model, reasoningEffort: effort } });
    const file = join(folder, `${createHash("sha256").update(text).digest("hex").slice(0, 16)}.json`);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(file, text, { mode: 0o600 });
    return [settingsOption, file];
  };
}

// Null when the configuration already gives a file of settings, because Droid takes only one.
export function createDroidModels(command: readonly string[], environment: NodeJS.ProcessEnv, home: string, now: () => number = Date.now, limits: ModelLimits = { list: longestList, question: longestQuestion, change: longestChange, goingBack: longestReturn }): Models | null {
  if (hasOwnSettings(command)) return null;
  const program = command[0] ?? "";
  let known: { readonly options: readonly ModelOption[]; readonly atMilliseconds: number } | null = null;
  let reading: Promise<OptionsRead> | null = null;

  // Droid keeps each question as a conversation, in a folder with the name of the temporary one, so nothing else is in it. The list leaves that folder empty.
  const inOwnFolder = <Value>(use: (folder: string) => Promise<Value>): Promise<Value> =>
    inEmptyFolder((folder) => use(folder).finally(() => rm(join(home, ".factory", "sessions", folder.replaceAll("/", "-")), { recursive: true, force: true })));

  async function readList(): Promise<OptionsRead> {
    const read = await inOwnFolder((folder) =>
      withProtocol({ program, folder, environment, timeLimit: limits.list }, async (request) => {
        const session = await request("session/new", { cwd: folder, mcpServers: [] });
        return session.kind === "result" ? { options: optionsIn(session.result), words: null } : { options: null, words: wordsIn(session.words) };
      }),
    );
    if (!read?.options) return { kind: "notRead", words: read ? read.words : `Droid ended, or didn't answer in ${limits.list / 1000} seconds.` };
    known = { options: read.options, atMilliseconds: now() };
    return { kind: "read" };
  }

  async function changeIn(folder: string, conversation: string, to: ChosenModel): Promise<ConversationChange> {
    let from: ModelAndEffort | null = null;
    const inConversation = <Value>(timeLimit: number, use: (request: Request, present: ModelAndEffort) => Promise<Value>, otherwise: (words: string | null) => Value) =>
      withProtocol({ program, folder, environment, timeLimit }, async (request) => {
        const loaded = await request("session/load", { sessionId: conversation, cwd: folder, mcpServers: [] });
        const present = pairIn(loaded);
        return present ? use(request, present) : otherwise(loaded.kind === "refused" ? wordsIn(loaded.words) : null);
      });
    const changed = await inConversation<ConversationChange>(limits.change, async (request, present) => {
      from = present;
      const { now: result, words } = await setIn(request, conversation, present, to);
      if (isSame(result, to)) return { kind: "changed", from: present };
      await setIn(request, conversation, result ?? { model: "", effort: null }, present);
      return failed(words);
    }, failed);
    if (changed) return changed;
    // It can have changed the model before it stopped.
    const before = from as ModelAndEffort | null;
    if (before) await inConversation(limits.goingBack, async (request, present) => void (await setIn(request, conversation, present, before)), () => undefined);
    return { kind: "failed", reason: "noAnswer", words: null };
  }

  return {
    get options() {
      return known?.options ?? null;
    },
    readOptions: async () => {
      if (known && now() - known.atMilliseconds < listIsGoodFor) return { kind: "read" };
      reading ??= readList().finally(() => {
        reading = null;
      });
      return reading;
    },
    ask: ({ model }) =>
      inOwnFolder(async (folder) => {
        const output = await run([program, ...question(model)], folder, environment, limits.question);
        return output === null ? { kind: "failed", reason: "noAnswer", words: null } : answerIn(output, model, known?.options ?? []);
      }),
    changeIn,
  };
}
