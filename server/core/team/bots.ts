import type { Folders } from "../ports/folders.ts";
import type { SessionStore } from "../ports/sessions.ts";
import type { NewBot, Store } from "../ports/store.ts";
import { instructionsFile } from "./instructions-file.ts";
import type { TeamProgram } from "./sessions.ts";

export type CreationOptions = {
  readonly store: Pick<Store, "createBot">;
  readonly sessions: Pick<SessionStore, "bot">;
  readonly folders: Pick<Folders, "createFile">;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly instructionsOf: (name: string) => string;
  readonly now: () => number;
};

export type BotCreation =
  | { readonly kind: "created"; readonly id: number; readonly instructions: "written" | "kept" | "failed" }
  | Exclude<ReturnType<Store["createBot"]>, { readonly kind: "created" }>
  | { readonly kind: "agentNotSupported" };

function instructionsAfter(written: readonly PromiseSettledResult<"created" | "alreadyExists">[]): "written" | "kept" | "failed" {
  if (written.some(({ status }) => status === "rejected")) return "failed";
  return written.some((result) => result.status === "fulfilled" && result.value === "alreadyExists") ? "kept" : "written";
}

export function createBotCreation({ store, sessions, folders, programs, instructionsOf, now }: CreationOptions): (request: NewBot) => Promise<BotCreation> {
  return async (request) => {
    const program = programs.get(request.agent);
    if (!program) return { kind: "agentNotSupported" };
    const creation = store.createBot(request, now());
    if (creation.kind !== "created") return creation;
    const { name: savedName, folder } = sessions.bot(creation.id) ?? request;
    const files = [{ name: instructionsFile, text: instructionsOf(savedName) }, ...program.agent.instructionFiles];
    const written = await Promise.allSettled(files.map(({ name, text }) => folders.createFile(folder, name, text)));
    return { kind: "created", id: creation.id, instructions: instructionsAfter(written) };
  };
}
