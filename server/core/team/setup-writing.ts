import { isInside } from "../ports/folders.ts";
import type { ModelStore } from "../ports/models.ts";
import type { Store } from "../ports/store.ts";
import type { FolderHere, SetupFile, SetupFiles } from "../ports/team-setup.ts";
import type { TeamHere } from "./setup-comparison.ts";
import { largestSetup, readSetup, setupFormat, setupVersion } from "./setup-file.ts";
import { teamHere } from "./team-setup.ts";

type SetupWritingParts = {
  readonly files: Pick<SetupFiles, "stateOf">;
  readonly store: Pick<Store, "projects" | "bots" | "removedBots" | "categories">;
  readonly models: Pick<ModelStore, "state">;
  readonly home: string;
};

type BotHere = TeamHere["bots"][number];
type ProjectHere = TeamHere["projects"][number];
// "isLink" is a folder that became a link to another place, where the app doesn't open the bot.
type WhyBotStaysOut = { readonly kind: "missing" | "notAFolder" | "unreadable" | "isLink" | "projectLeftOut" } | { readonly kind: "notAccepted"; readonly problems: readonly string[] };

export type WrittenSetup =
  | {
      readonly kind: "written";
      readonly text: string;
      readonly projectsLeftOut: readonly { readonly name: string; readonly problems: readonly string[] }[];
      readonly botsLeftOut: readonly { readonly bot: number; readonly project: string; readonly name: string; readonly folder: string; readonly because: WhyBotStaysOut }[];
    }
  | { readonly kind: "tooLarge" };
export type SetupWriting = () => Promise<WrittenSetup>;

const foldersAtOnce = 20;
const read = "file";

const textOf = ({ projects, bots }: SetupFile): string => `${JSON.stringify({ format: setupFormat, version: setupVersion, projects, bots }, null, 2)}\n`;

// The reader itself says what it wouldn't accept, so one name can't make the whole file useless.
function problemsAt(place: string, file: SetupFile): readonly string[] {
  const answer = readSetup(new TextEncoder().encode(textOf(file)), read);
  const start = `${read}: ${place}.`;
  return answer.kind === "read" ? [] : answer.problems.map((problem) => (problem.startsWith(start) ? problem.slice(start.length) : problem));
}

function folderIn(folder: string, home: string): string {
  if (!isInside(folder, home)) return folder;
  return `~/${folder.slice(home === "/" ? 1 : home.length + 1)}`;
}

const inFile = ({ project, name, category, description, agent, folder, model, class: ownClass, color, lead = null }: BotHere, home: string): SetupFile["bots"][number] => ({ project, name, category, description, agent, folder: folderIn(folder, home), model, class: ownClass, color, lead });

function whyOut(bot: BotHere, project: ProjectHere | undefined, state: FolderHere | undefined, home: string): WhyBotStaysOut | null {
  if (!project) return { kind: "projectLeftOut" };
  if (!state) return { kind: "unreadable" };
  if (state.kind !== "folder") return { kind: state.kind };
  if (state.realPath !== bot.folder) return { kind: "isLink" };
  const problems = problemsAt("bots[0]", { projects: [project], bots: [inFile(bot, home)] });
  return problems.length > 0 ? { kind: "notAccepted", problems } : null;
}

// It only reads: the user chooses where the text is saved.
export function createSetupWriting({ files, store, models, home }: SetupWritingParts): SetupWriting {
  return async () => {
    const here = teamHere({ store, models });
    const { realPath: realHome } = await files.stateOf(home);
    const states: FolderHere[] = [];
    for (let first = 0; first < here.bots.length; first += foldersAtOnce) states.push(...(await Promise.all(here.bots.slice(first, first + foldersAtOnce).map(({ folder }) => files.stateOf(folder)))));
    const projects = here.projects.map((project) => ({ project, problems: problemsAt("projects[0]", { projects: [project], bots: [] }) }));
    const accepted = new Map(projects.filter(({ problems }) => problems.length === 0).map(({ project }) => [project.name, project]));
    const bots = here.bots.map((bot, index) => ({ bot, because: whyOut(bot, accepted.get(bot.project), states[index], realHome) }));
    const text = textOf({ projects: [...accepted.values()], bots: bots.filter(({ because }) => because === null).map(({ bot }) => inFile(bot, realHome)) });
    if (new TextEncoder().encode(text).length > largestSetup) return { kind: "tooLarge" };
    return {
      kind: "written",
      text,
      projectsLeftOut: projects.filter(({ problems }) => problems.length > 0).map(({ project, problems }) => ({ name: project.name, problems })),
      botsLeftOut: bots.flatMap(({ bot: { id, project, name, folder }, because }) => (because ? [{ bot: id, project, name, folder, because }] : [])),
    };
  };
}
