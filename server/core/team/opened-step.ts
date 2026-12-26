import { isInside } from "../ports/folders.ts";
import { flattened } from "../ports/one-line.ts";
import type { OpenedStep, StepSought } from "../ports/steps.ts";
import { closedFileOf } from "./closed-files.ts";
import { createConversationReading, type ConversationOptions } from "./conversation.ts";
import { shortPath } from "./step-text.ts";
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

// The whole path of a file that the agent wrote, without "." and "..".
function placeOf(folder: string, file: string): string {
  const parts = (file.startsWith("/") ? file : `${folder}/${file}`).split("/").filter((part) => part !== "" && part !== ".");
  return `/${parts.reduce<readonly string[]>((kept, part) => (part === ".." ? kept.slice(0, -1) : [...kept, part]), []).join("/")}`;
}

export function createOpenStep({ realPath, foldersOfApp, ...options }: Options): OpenStep {
  const { open } = createConversationReading(options);

  const closes = (path: string, folder: string): boolean => path !== folder && closedFileOf(isInside(path, folder) ? folder : "", path, foldersOfApp) !== null;

  // A link can have another name than its file, so the real path is looked at too. A path that can't be followed stays closed.
  async function isClosed(path: string, realFolder: string): Promise<boolean> {
    const real = await realPath(path);
    return real !== null && closes(real, realFolder);
  }

  async function hasClosedFile(folder: string, files: OpenedStep["files"]): Promise<boolean> {
    if (files === "notKnown") return true;
    const paths = files.map((file) => placeOf(folder, file));
    if (paths.some((path) => closes(path, folder))) return true;
    if (!paths.length) return false;
    // A search can name hundreds of files, so the folder is followed only once.
    const realFolder = (await realPath(folder).catch(() => null)) ?? folder;
    return (await Promise.all(paths.map((path) => isClosed(path, realFolder).catch(() => true)))).some(Boolean);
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
    const { tool, doing, state, input, result, file } = shown;
    if (await hasClosedFile(folder, files)) return { kind: "closed", tool, doing, state };
    return { kind: "open", ...shown, ...(file !== undefined && { file: flattened(shortPath(file, folder)) }), input: { ...input, text: plain(input.text) }, result: result === null || result === "tooLarge" ? result : { ...result, text: plain(result.text) } };
  };
}
