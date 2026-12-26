import type { ChosenBot, CreatedSetup, RefusedPart, SetupCreationStore, LeadLeftOut } from "../ports/setup-creation.ts";
import type { SetupFile, SetupFiles } from "../ports/team-setup.ts";
import type { Instructions, InstructionsWriter } from "./bots.ts";
import { optionOf } from "./model-rules.ts";
import type { TeamProgram } from "./sessions.ts";
import { folderAt } from "./setup-file.ts";
import { readSetupAt, type SetupPlace } from "./team-setup.ts";

type InProject = { readonly project: string; readonly name: string };
type FileBot = SetupFile["bots"][number];

// "mark" is the one of the file that the page showed, and "folder" the real path that it showed for the bot.
export type SetupChoice = {
  readonly mark: string;
  readonly projects: readonly string[];
  readonly categories: readonly InProject[];
  readonly bots: readonly (InProject & { readonly folder: string; readonly reusesFolder: boolean })[];
};
type Refused = Extract<CreatedSetup, { readonly kind: "refused" }>;
export type SetupCreation =
  | { readonly kind: "created"; readonly bots: readonly (InProject & { readonly id: number; readonly instructions: Instructions })[]; readonly leadsLeftOut: readonly LeadLeftOut[] }
  | { readonly kind: "fileChanged" }
  | { readonly kind: "notInFile" }
  | { readonly kind: "refused"; readonly part: RefusedPart; readonly reason: Refused["reason"] | "agentNotSupported" | "modelNotOffered" | "modelsNotRead" };

type SetupCreationParts = {
  readonly setup: SetupPlace | null;
  readonly files: Pick<SetupFiles, "read">;
  readonly home: string;
  readonly programs: ReadonlyMap<string, TeamProgram>;
  readonly store: SetupCreationStore;
  readonly writeInstructions: InstructionsWriter;
  readonly newRequest: () => string;
  readonly now: () => number;
};

const keyOf = ({ project, name }: InProject): string => JSON.stringify([project, name]);

// In the order of the file. Null when a choice isn't in the file, or is there twice.
function chosenIn<Item>(items: readonly Item[], keyFor: (item: Item) => string, chosen: readonly string[]): readonly Item[] | null {
  const wanted = new Set(chosen);
  const found = items.filter((item) => wanted.has(keyFor(item)));
  return found.length === chosen.length ? found : null;
}

export function createSetupCreation({ setup, files, home, programs, store, writeInstructions, newRequest, now }: SetupCreationParts): (choice: SetupChoice) => Promise<SetupCreation> {
  function problemWith({ project, name, agent, model }: FileBot): Extract<SetupCreation, { readonly kind: "refused" }> | null {
    const program = programs.get(agent);
    const part = { kind: "bot", project, name } as const;
    if (!program) return { kind: "refused", part, reason: "agentNotSupported" };
    if (model && program.models?.options === null) return { kind: "refused", part, reason: "modelsNotRead" };
    if (model && !optionOf(program.models?.options ?? [], { model: model.name, effort: model.effort })) return { kind: "refused", part, reason: "modelNotOffered" };
    return null;
  }

  return async (choice) => {
    const read = setup && (await readSetupAt(setup, files));
    if (read?.kind !== "read" || read.mark !== choice.mark) return { kind: "fileChanged" };
    const { file } = read;
    const projects = chosenIn(file.projects, ({ name }) => name, choice.projects);
    const categories = chosenIn(file.projects.flatMap(({ name: project, categories: names }) => names.map((name) => ({ project, name }))), keyOf, choice.categories.map(keyOf));
    const bots = chosenIn(file.bots, keyOf, choice.bots.map(keyOf));
    if (!projects || !categories || !bots) return { kind: "notInFile" };
    await Promise.all([...new Set(bots.flatMap(({ agent, model }) => (model ? [agent] : [])))].map((agent) => programs.get(agent)?.models?.readOptions?.()));
    const problem = bots.map(problemWith).find((each) => each !== null);
    if (problem) return problem;
    const shown = new Map(choice.bots.map((bot) => [keyOf(bot), bot]));
    const chosenBots = bots.map((bot): ChosenBot => {
      const { folder: shownFolder = "", reusesFolder = false } = shown.get(keyOf(bot)) ?? {};
      return { ...bot, folder: folderAt(bot.folder, home), shownFolder, reusesFolder, model: bot.model && { model: bot.model.name, effort: bot.model.effort, request: newRequest() } };
    });
    const created = store.createChosen({ projects: projects.map(({ name, cardPrefix }) => ({ name, cardPrefix })), categories, bots: chosenBots }, now());
    if (created.kind === "refused") return created;
    const answered = [];
    for (const { id, project, name, agent, folder } of created.bots) answered.push({ id, project, name, instructions: await writeInstructions({ name, agent, folder }) });
    return { kind: "created", bots: answered, leadsLeftOut: created.leadsLeftOut };
  };
}
