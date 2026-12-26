import { isAbsolute, resolve } from "node:path";
import { isInside } from "../ports/folders.ts";
import type { OpenedStep, StepSought } from "../ports/steps.ts";
import { closedFileOf } from "./closed-files.ts";
import { createConversationReading, type ConversationOptions } from "./conversation.ts";
import { controls } from "../text.ts";

export type StepAnswerOf =
  | ({ readonly kind: "open" } & Omit<OpenedStep, "files">)
  | ({ readonly kind: "closed" } & Pick<OpenedStep, "tool" | "doing" | "state">);
export type StepRefusal = "notFound" | "agentNotConfigured" | "notSupported" | "stepNotFound" | "tooLarge";
export type OpenStep = (bot: number, sought: StepSought) => Promise<StepAnswerOf | StepRefusal>;

type Options = ConversationOptions & { readonly realPath: (path: string) => Promise<string | null>; readonly foldersOfApp: readonly string[] };

const colors = new RegExp(String.raw`\u001b\[[0-9;?]*[ -/]*[@-~]`, "g");
const hidden = /\p{Bidi_Control}/gu;
const plain = (text: string): string => text.replaceAll("\r\n", "\n").replaceAll(colors, "").replaceAll(controls, "").replaceAll(hidden, "");

export function createOpenStep({ realPath, foldersOfApp, ...options }: Options): OpenStep {
  const { open } = createConversationReading(options);

  const closes = (path: string, folder: string): boolean => path !== folder && closedFileOf(isInside(path, folder) ? folder : "", path, foldersOfApp) !== null;

  // A link can have another name than its file, so the real path is looked at too. A path that can't be followed stays closed.
  async function isClosed(folder: string, file: string): Promise<boolean> {
    const path = isAbsolute(file) ? resolve(file) : resolve(folder, file);
    const [realFolder, real] = await Promise.all([realPath(folder), realPath(path)]);
    return closes(path, folder) || (real !== null && closes(real, realFolder ?? folder));
  }

  async function hasClosedFile(folder: string, files: OpenedStep["files"]): Promise<boolean> {
    if (files === "notKnown") return true;
    return (await Promise.all(files.map((file) => isClosed(folder, file).catch(() => true)))).some(Boolean);
  }

  return async (bot, sought) => {
    const opened = await open(bot);
    if (typeof opened === "string") return opened;
    const { folder, conversations, conversation } = opened;
    if (!conversations.readStep) return "notSupported";
    const step = conversation === null ? "notFound" : await conversations.readStep(folder, conversation, sought);
    if (step === "notFound") return "stepNotFound";
    if (step === "tooLarge") return step;
    const { files, ...shown } = step;
    const { tool, doing, state, input, result } = shown;
    if (await hasClosedFile(folder, files)) return { kind: "closed", tool, doing, state };
    return { kind: "open", ...shown, input: { ...input, text: plain(input.text) }, result: result === null || result === "tooLarge" ? result : { ...result, text: plain(result.text) } };
  };
}
