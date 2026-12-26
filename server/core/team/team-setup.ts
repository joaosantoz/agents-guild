import type { ModelStore } from "../ports/models.ts";
import type { Store } from "../ports/store.ts";
import type { SetupBytes, SetupFiles } from "../ports/team-setup.ts";
import { compareSetup, type TeamHere } from "./setup-comparison.ts";
import { folderAt, largestSetup, readSetup } from "./setup-file.ts";

type TeamSetupParts = {
  // "written" is the path as the configuration has it.
  readonly setup: { readonly written: string; readonly path: string } | null;
  readonly files: SetupFiles;
  readonly store: Pick<Store, "projects" | "bots" | "removedBots" | "categories">;
  readonly models: Pick<ModelStore, "state">;
  readonly home: string;
  readonly writersOf: (path: string) => Promise<string | null>;
};

type Refused = { readonly kind: "refused"; readonly file: string; readonly warning: string | null; readonly problems: readonly string[]; readonly total: number };
type Compared = { readonly kind: "read"; readonly file: string; readonly warning: string | null } & ReturnType<typeof compareSetup>;
export type TeamSetup = () => Promise<{ readonly kind: "none" } | Refused | Compared>;

const mostBotsAtOnce = 20;

function problemWithBytes(read: Exclude<SetupBytes, { readonly kind: "read" }>, written: string): string {
  if (read.kind === "unreadable") return `${written} can't be read: ${read.code}.`;
  return { missing: `${written} doesn't exist.`, brokenLink: `${written} is a link to a file that doesn't exist.`, notAFile: `${written} isn't a file.`, tooLarge: `${written} has more than ${largestSetup / 1024 / 1024} MB.` }[read.kind];
}

export function teamHere({ store, models }: Pick<TeamSetupParts, "store" | "models">): TeamHere {
  const categories = new Map(store.categories().map((each) => [each.project, each.categories]));
  const projects = store.projects().map(({ id, name, cardPrefix }) => ({ id, name, cardPrefix, categories: categories.get(id) ?? [] }));
  return {
    projects: projects.map(({ name, cardPrefix, categories: own }) => ({ name, cardPrefix, categories: own.map((category) => category.name) })),
    bots: projects.flatMap((project) =>
      store.bots(project.id).map(({ id, name, description, agent, folder, look }) => {
        const chosen = models.state(id)?.chosen ?? null;
        const category = project.categories.find(({ bots }) => bots.includes(id))?.name ?? null;
        return { id, project: project.name, name, category, description, agent, folder, model: chosen && { name: chosen.model, effort: chosen.effort }, class: look.class, color: look.color };
      }),
    ),
    removed: projects.flatMap((project) => store.removedBots(project.id).map(({ name, folder }) => ({ project: project.name, name, folder }))),
  };
}

// It reads the file again at each call, and changes nothing.
export function createTeamSetup({ setup, files, store, models, home, writersOf }: TeamSetupParts): TeamSetup {
  return async () => {
    if (!setup) return { kind: "none" };
    const { written, path } = setup;
    const writers = await writersOf(path).catch(() => null);
    const shared = { file: written, warning: writers && `${written}: who writes in this file proposes the projects and the bots of the team. ${writers}` };
    const bytes = await files.read(path, largestSetup);
    if (bytes.kind !== "read") return { kind: "refused", ...shared, problems: [problemWithBytes(bytes, written)], total: 1 };
    const read = readSetup(bytes.bytes, written);
    if (read.kind === "refused") return { kind: "refused", ...shared, problems: read.problems, total: read.total };
    const places = read.file.bots.map(({ folder }) => folderAt(folder, home));
    const folders = [];
    for (let first = 0; first < places.length; first += mostBotsAtOnce) folders.push(...(await Promise.all(places.slice(first, first + mostBotsAtOnce).map(files.stateOf))));
    return { kind: "read", ...shared, ...compareSetup(read.file, teamHere({ store, models }), folders) };
  };
}
