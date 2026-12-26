import type { Folders } from "../ports/folders.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { NewBot, Store } from "../ports/store.ts";
import { instructionsFile } from "./instructions-file.ts";
import type { TeamProgram } from "./sessions.ts";

export type Instructions = "written" | "kept" | "failed";
export type InstructionsWriter = (bot: { readonly name: string; readonly agent: string; readonly folder: string }) => Promise<Instructions>;

export type CreationOptions = {
  readonly store: Pick<Store, "createBot">;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly writeInstructions: InstructionsWriter;
  readonly now: () => number;
};

export type BotCreation =
  | { readonly kind: "created"; readonly id: number; readonly instructions: Instructions }
  | Exclude<ReturnType<Store["createBot"]>, { readonly kind: "created" }>
  | { readonly kind: "agentNotSupported" };

function instructionsAfter(written: readonly PromiseSettledResult<"created" | "alreadyExists">[]): Instructions {
  if (written.some(({ status }) => status === "rejected")) return "failed";
  return written.some((result) => result.status === "fulfilled" && result.value === "alreadyExists") ? "kept" : "written";
}

// It never replaces a file that exists.
export function createInstructionsWriter({ folders, programs, instructionsOf }: { readonly folders: Pick<Folders, "createFile">; readonly programs: ReadonlyMap<string, TeamProgram>; readonly instructionsOf: (name: string) => string }): InstructionsWriter {
  return async ({ name: savedName, agent, folder }) => {
    const files = [{ name: instructionsFile, text: instructionsOf(savedName) }, ...(programs.get(agent)?.agent.instructionFiles ?? [])];
    return instructionsAfter(await Promise.allSettled(files.map(({ name, text }) => folders.createFile(folder, name, text))));
  };
}

export function createBotCreation({ store, sessions, programs, writeInstructions, now }: CreationOptions): (request: NewBot) => Promise<BotCreation> {
  return async (request) => {
    if (!programs.has(request.agent)) return { kind: "agentNotSupported" };
    const creation = store.createBot(request, now());
    if (creation.kind !== "created") return creation;
    const { name: savedName, folder } = sessions.bot(creation.id) ?? request;
    return { kind: "created", id: creation.id, instructions: await writeInstructions({ name: savedName, agent: request.agent, folder }) };
  };
}
