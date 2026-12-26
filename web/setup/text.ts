import type { WhyBotStaysOut, WrittenSetupAnswer } from "../../contract/setup-writing.ts";
import type { CreateSetupAnswer, SetupBot, SetupBotValues, SetupFolder, SetupProject } from "../../contract/team-setup.ts";
import type { BotClass, BotColor } from "../../contract/team.ts";
import { colorOfNumber, shades } from "../bots/colors.ts";
import { drawings } from "../bots/drawings.ts";
import type { SetupRefusal } from "./requests.ts";

export const countText = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
const listText = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

const classText = (value: string | null): string => (value === null ? "Apprentice" : (drawings[value as BotClass]?.name ?? value));
const colorText = (value: string | null): string => (value === null ? "the app chooses the color" : (shades[value as BotColor]?.name.toLowerCase() ?? value));
export const lookText = ({ class: own, color }: Pick<SetupBotValues, "class" | "color">): string => (color === null ? `${classText(own)}, and ${colorText(color)}` : `${classText(own)}, ${colorText(color)}`);
export const modelText = (model: SetupBotValues["model"]): string => (model ? `${model.name}, ${model.effort} effort` : "the one of the agent");

const folderTexts: Readonly<Record<Exclude<SetupFolder["kind"], "folder">, string>> = {
  missing: "This folder isn't there. Make it, and read the file again.",
  notAFolder: "This isn't a folder. Correct the file.",
  unreadable: "This folder can't be read. Allow it, and read the file again.",
};

export const removedText = "You removed this bot here. It comes back as a new one, without its conversation.";

type InFile = Extract<SetupBot, { readonly state: "onlyInFile" | "conflict" }>;

function conflictText(card: Extract<SetupBot, { readonly state: "conflict" }>, all: readonly SetupBot[], nameOf: (bot: number) => string): string {
  const [ofFolder, ofName] = card.bots;
  if (ofFolder !== undefined && ofName !== undefined) return `Its folder is of ${nameOf(ofFolder)} here, and its name is of ${nameOf(ofName)}. Correct the file.`;
  const twins = all.flatMap((one) => (one !== card && one.state === "conflict" && one.bots.some((bot) => card.bots.includes(bot)) ? [one.inFile.name] : []));
  return twins.length ? `It is the same bot here as ${listText(twins)} of the file. Correct the file.` : `It is the same bot here as another one of the file. Correct the file.`;
}

// Why a bot of the file can't be created now, or null.
export function stopOf(bot: InFile, all: readonly SetupBot[], agents: readonly string[], nameOf: (bot: number) => string): string | null {
  if (bot.state === "conflict") return conflictText(bot, all, nameOf);
  if (bot.folder.kind !== "folder") return folderTexts[bot.folder.kind];
  return agents.includes(bot.inFile.agent) ? null : `This computer has no agent named ${bot.inFile.agent}. Add it to your configuration, and read the file again.`;
}

const fieldNames: Readonly<Record<keyof SetupBotValues, string>> = { project: "Project", name: "Name", category: "Category", lead: "Lead", description: "Description", agent: "Agent", folder: "Folder", model: "Model", class: "Class", color: "Color" };

function valueText(values: SetupBotValues, field: keyof SetupBotValues): string {
  if (field === "model") return modelText(values.model);
  if (field === "class") return classText(values.class);
  if (field === "color") return colorText(values.color);
  if (field === "lead") return values.lead ?? "No lead";
  return values[field] || (field === "category" ? "No category" : "No description");
}

export function differenceTexts({ bot, here, inFile, differences }: Extract<SetupBot, { readonly state: "same" | "different" }>) {
  return differences.map(({ field, canUse }) => ({ field: fieldNames[field], here: field === "color" && here.color === null ? `${colorText(colorOfNumber(bot))}, chosen by the app` : valueText(here, field), inFile: valueText(inFile, field), canUse }));
}

export const prefixTexts = (projects: readonly SetupProject[]): readonly string[] =>
  projects.flatMap(({ name, cardPrefix: { here, inFile } }) => (here !== null && inFile !== null && here !== inFile ? [`The cards of ${name} are ${here} here, and ${inFile} in the file. The prefix can't be changed.`] : []));

export function barText({ isConnected, bots, projects, categories }: { readonly isConnected: boolean; readonly bots: number; readonly projects: number; readonly categories: number }): string {
  if (!isConnected) return "No connection. Nothing can be created now.";
  if (!bots) return "Mark a bot to create it.";
  const together = [...(projects ? [countText(projects, "new project")] : []), ...(categories ? [countText(categories, "new category", "new categories")] : [])];
  return `${together.length ? `With ${together.join(" and ")}. ` : ""}They stay off until you turn them on.`;
}

// A file that can't be read at all has one problem, whose text has the path.
export const mistakesText = (total: number): string => (total > 1 ? `has ${total} mistakes. Nothing was created.` : "can't be used as it is. Nothing was created.");

export const changedText = "The file changed after this page showed it. Nothing was created. This is the new one: look at it, and create again.";

export function refusalText({ code, message, part }: SetupRefusal): string {
  if (code === "setup_changed") return changedText;
  if (code === "no_answer") return "The server didn't answer. Read the file again to see what was created. The same bot is never created twice.";
  if (code === "folder_not_found" && part?.kind === "bot") return `Nothing was created, because the folder of ${part.name} isn't there anymore, or can't be reached.`;
  const reason = message.replace(/ ?Nothing was created\.$/, "");
  return `Nothing was created. ${part ? `${part.name}: ` : ""}${reason}`;
}

export function instructionsText(result: CreateSetupAnswer["bots"][number]["instructions"], folder: string): string {
  if (result === "kept") return "Uses the AGENTS.md of its folder.";
  if (result === "written") return `The app wrote a first AGENTS.md in ${folder}. If you have yours, put it in its place.`;
  return `The app couldn't write an AGENTS.md in ${folder}. Write one before you turn the bot on.`;
}

export const leadLeftOutText = (lead: string): string => `Answers to you. ${lead}, its lead in the file, isn't here.`;

function outText({ name, because }: WrittenSetupAnswer["botsLeftOut"][number]): string {
  const reasons: Readonly<Record<Exclude<WhyBotStaysOut["kind"], "notAccepted">, string>> = {
    missing: "its folder isn't there anymore",
    notAFolder: "its folder is a file now",
    unreadable: "its folder can't be read",
    isLink: "its folder became a link to another place",
    projectLeftOut: "its project stayed out",
  };
  return `${name}, because ${because.kind === "notAccepted" ? because.problems.join(", ") : reasons[because.kind]}`;
}

export function writtenText({ text, botsLeftOut, projectsLeftOut }: WrittenSetupAnswer): string {
  const { bots } = JSON.parse(text) as { readonly bots: readonly unknown[] };
  const projects = projectsLeftOut.map(({ name, problems }) => `the project ${name}, because ${problems.join(", ")}`);
  const out = [...projects, ...botsLeftOut.map(outText)];
  return `team.json has ${countText(bots.length, "bot")}.${out.length ? ` ${out.length} stayed out: ${out.join("; ")}.` : ""}`;
}
