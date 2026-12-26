import { comparedCategoryName } from "../ports/categories.ts";
import type { FolderHere, SetupFile } from "../ports/team-setup.ts";

type FileBot = SetupFile["bots"][number];
type FileProject = SetupFile["projects"][number];
type Field = keyof FileBot;

export type TeamHere = {
  readonly projects: SetupFile["projects"];
  readonly bots: readonly (FileBot & { readonly id: number })[];
  readonly removed: readonly { readonly project: string; readonly name: string; readonly folder: string }[];
};
type BotHere = TeamHere["bots"][number];
type Folder = { readonly path: string; readonly kind: FolderHere["kind"] };

export type ComparedProject = {
  readonly state: "onlyInFile" | "onlyHere" | "same" | "different";
  readonly name: string;
  readonly cardPrefix: { readonly inFile: string | null; readonly here: string | null };
  readonly categories: readonly { readonly name: string; readonly state: "onlyInFile" | "onlyHere" | "same" }[];
};
export type ComparedBot =
  | { readonly state: "onlyInFile"; readonly inFile: FileBot; readonly folder: Folder; readonly wasRemoved: boolean }
  | { readonly state: "onlyHere"; readonly bot: number; readonly here: FileBot }
  | { readonly state: "same" | "different"; readonly bot: number; readonly inFile: FileBot; readonly here: FileBot; readonly folder: Folder; readonly differences: readonly { readonly field: Field; readonly canUse: boolean }[] }
  | { readonly state: "conflict"; readonly bots: readonly number[]; readonly inFile: FileBot; readonly folder: Folder };

const fields: readonly Field[] = ["project", "name", "category", "description", "agent", "folder", "model", "class", "color", "lead"];
// The app has no way to change these in a bot that exists.
const fixed: readonly Field[] = ["project", "agent", "folder"];

function categoriesOf(inFile: readonly string[], here: readonly string[]): ComparedProject["categories"] {
  const [namesInFile, namesHere] = [inFile, here].map((names) => new Set(names.map(comparedCategoryName)));
  return [
    ...inFile.map((name) => ({ name, state: namesHere?.has(comparedCategoryName(name)) ? ("same" as const) : ("onlyInFile" as const) })),
    ...here.filter((name) => !namesInFile?.has(comparedCategoryName(name))).map((name) => ({ name, state: "onlyHere" as const })),
  ];
}

function comparedProject(inFile: FileProject, here: FileProject | undefined): ComparedProject {
  const stateHere = here?.cardPrefix === inFile.cardPrefix ? "same" : "different";
  return { state: here ? stateHere : "onlyInFile", name: inFile.name, cardPrefix: { inFile: inFile.cardPrefix, here: here?.cardPrefix ?? null }, categories: categoriesOf(inFile.categories, here?.categories ?? []) };
}

function isSame(field: Field, inFile: FileBot, here: FileBot, folder: Folder): boolean {
  if (field === "folder") return folder.path === here.folder;
  if (field === "model") return inFile.model?.name === here.model?.name && inFile.model?.effort === here.model?.effort;
  if (field === "category") return comparedCategoryName(inFile.category ?? "") === comparedCategoryName(here.category ?? "");
  if (field === "lead" && inFile.lead === undefined) return true;
  return inFile[field] === here[field];
}

const valuesOf = ({ id: _id, ...values }: BotHere): FileBot => values;

// "folders" has the place of each bot of the file on this computer, in the order of the file.
export function compareSetup(file: SetupFile, here: TeamHere, folders: readonly FolderHere[]): { readonly projects: readonly ComparedProject[]; readonly bots: readonly ComparedBot[] } {
  const projectsInFile = new Set(file.projects.map(({ name }) => name));
  const placed = file.bots.map((inFile, index) => {
    const { realPath = inFile.folder, kind = "unreadable" } = folders[index] ?? {};
    return {
      inFile,
      folder: { path: realPath, kind },
      byFolder: here.bots.find((bot) => bot.folder === realPath),
      byName: here.bots.find((bot) => bot.project === inFile.project && bot.name === inFile.name),
    };
  });
  const foundByFolder = Map.groupBy(placed, ({ byFolder }) => byFolder?.id);

  function compared({ inFile, folder, byFolder, byName }: (typeof placed)[number]): ComparedBot {
    const found = byFolder ?? byName;
    if (!found) {
      const wasRemoved = here.removed.some((bot) => bot.folder === folder.path || (bot.project === inFile.project && bot.name === inFile.name));
      return { state: "onlyInFile", inFile, folder, wasRemoved };
    }
    const others = (foundByFolder.get(found.id) ?? []).filter((other) => other.inFile !== inFile);
    if (others.length > 0 || (byName && byName !== found)) return { state: "conflict", bots: [...new Set([found.id, byName?.id ?? found.id])], inFile, folder };
    const differences = fields.filter((field) => !isSame(field, inFile, found, folder)).map((field) => ({ field, canUse: !fixed.includes(field) }));
    return { state: differences.length > 0 ? "different" : "same", bot: found.id, inFile, here: valuesOf(found), folder, differences };
  }

  const pointed = new Set(placed.flatMap(({ byFolder, byName }) => [byFolder?.id, byName?.id]));
  return {
    projects: [
      ...file.projects.map((project) => comparedProject(project, here.projects.find(({ name }) => name === project.name))),
      ...here.projects.filter(({ name }) => !projectsInFile.has(name)).map(({ name, cardPrefix, categories }) => ({ state: "onlyHere" as const, name, cardPrefix: { inFile: null, here: cardPrefix }, categories: categoriesOf([], categories) })),
    ],
    bots: [...placed.map(compared), ...here.bots.filter(({ id }) => !pointed.has(id)).map((bot) => ({ state: "onlyHere" as const, bot: bot.id, here: valuesOf(bot) }))],
  };
}
