import { comparedCategoryName } from "../ports/categories.ts";
import type { SetupFile } from "../ports/team-setup.ts";
import { botName, categoryName, description, jsonOfFormat, line, lineUpTo, problemWithFolder } from "./file-fields.ts";
import { createFileProblems, type FileProblems, listOf, missable, numberFrom, objectOf, oneOf, orNull, textWith } from "./file-readers.ts";

export const setupFormat = "agents-guild-setup";
export const setupVersion = 1;
export const largestSetup = 1024 * 1024;

export type SetupRead = { readonly kind: "read"; readonly file: SetupFile } | { readonly kind: "refused"; readonly problems: readonly string[]; readonly total: number };

const home = "~/";
export const folderAt = (folder: string, homeFolder: string): string => (folder.startsWith(home) ? `${homeFolder === "/" ? "" : homeFolder}/${folder.slice(home.length)}` : folder);

const setup = objectOf({
  format: oneOf([setupFormat]),
  version: numberFrom(setupVersion, setupVersion),
  projects: listOf(objectOf({ name: line, cardPrefix: line, categories: listOf(categoryName) })),
  bots: listOf(
    objectOf({
      project: line,
      name: botName,
      category: orNull(categoryName),
      description,
      agent: line,
      folder: textWith((path) => problemWithFolder(folderAt(path, "/"))),
      model: orNull(objectOf({ name: lineUpTo(200), effort: lineUpTo(20) })),
      class: orNull(lineUpTo(40)),
      color: orNull(lineUpTo(40)),
      lead: missable(orNull(botName)),
    }),
  ),
});

function once(keys: readonly string[], placeOf: (index: number) => string, problem: string, problems: FileProblems): void {
  const seen = new Set<string>();
  keys.forEach((key, index) => {
    if (seen.has(key)) problems.add(placeOf(index), problem);
    seen.add(key);
  });
}

// The places of the bots that lead themselves, directly or through others.
function leadingThemselves(bots: SetupFile["bots"]): readonly number[] {
  const keyOf = (project: string, name: string): string => JSON.stringify([project, name]);
  const leads = new Map(bots.map(({ project, name, lead }) => [keyOf(project, name), lead ? keyOf(project, lead) : null]));
  return bots.flatMap(({ project, name }, index) => {
    const own = keyOf(project, name);
    const above = new Set<string>();
    for (let lead = leads.get(own); lead && !above.has(lead); lead = leads.get(lead)) above.add(lead);
    return above.has(own) ? [index] : [];
  });
}

// What one part of the file says about another.
function checkSetup({ projects, bots }: SetupFile, problems: FileProblems): void {
  once(projects.map(({ name }) => name), (index) => `projects[${index}].name`, "is the name of another project", problems);
  once(projects.map(({ cardPrefix }) => cardPrefix), (index) => `projects[${index}].cardPrefix`, "is the prefix of another project", problems);
  projects.forEach(({ categories }, project) => once(categories.map(comparedCategoryName), (index) => `projects[${project}].categories[${index}]`, "is the name of another category of this project", problems));
  once(bots.map(({ project, name }) => JSON.stringify([project, name])), (index) => `bots[${index}].name`, "is the name of another bot of this project", problems);
  once(bots.map(({ folder }) => folder), (index) => `bots[${index}].folder`, "is the folder of another bot", problems);
  leadingThemselves(bots).forEach((index) => problems.add(`bots[${index}].lead`, "makes the bot lead itself, directly or through others"));
  const known = new Map(projects.map(({ name, categories }) => [name, new Set(categories.map(comparedCategoryName))]));
  bots.forEach(({ project, category }, index) => {
    const categories = known.get(project);
    if (!categories) problems.add(`bots[${index}].project`, "is a project that isn't in the file");
    if (categories && category !== null && !categories.has(comparedCategoryName(category))) problems.add(`bots[${index}].category`, "isn't a category of its project in the file");
  });
}

// Each problem begins with "name", the path of the file as the user wrote it.
export function readSetup(bytes: Uint8Array, name: string): SetupRead {
  const json = jsonOfFormat(bytes, { name, format: setupFormat, version: setupVersion, largest: largestSetup });
  if (json.kind === "refused") return { kind: "refused", problems: [json.problem], total: 1 };
  const problems = createFileProblems();
  const file = setup(json.value, "", problems);
  if (file && problems.found().total === 0) checkSetup(file, problems);
  const found = problems.found();
  if (file && found.total === 0) return { kind: "read", file };
  return { kind: "refused", total: found.total, problems: found.problems.map(({ place, problem }) => (place === "" ? `${name} ${problem}` : `${name}: ${place} ${problem}`)) };
}
