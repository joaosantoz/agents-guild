import { inputRule } from "./input.ts";
import type { CategoryChangeAction, CommandAnswer, TeamAction } from "../../contract/command.ts";

export const teamUsage = `Usage:
  guild team show
  guild team describe BOT --version VERSION "TEXT"
  guild team look BOT --version VERSION [--class CLASS] [--color COLOR]
  guild team lead BOT LEAD --version VERSION
  guild team lead BOT --none --version VERSION
  guild team move BOT "CATEGORY" --version VERSION
  guild team move BOT --none --version VERSION
  guild team category create "NAME" --version VERSION
  guild team category rename "CATEGORY" "NAME" --version VERSION
  guild team category order "CATEGORY" "CATEGORY" --version VERSION

show gives the categories of the project in their order, and the description, the look and the lead of each bot, with their versions. It also gives the classes and the colors that exist.
The others need the permission to organize the team, which only the user gives, on the page.
describe changes what the other bots read about BOT. Its VERSION is the one of the description.
look changes the class, the color or both. What you leave out stays, and its VERSION is the one of the look.
lead says who leads BOT, only to organize the team. The lead gives no permission and approves nothing. With --none, BOT answers to the user. Its VERSION is the one of the lead.
The others use the version of the categories.
order takes the name of every category.
${inputRule}
`;

const isVersion = (word: string | undefined): boolean => /^[1-9]\d{0,14}$/.test(word ?? "");

function categoryChangeOf([command, first, second, ...others]: readonly string[]): CategoryChangeAction | null {
  if (command === "move") return first && second !== undefined && !others.length ? { kind: "move", bot: first, category: second === "--none" ? null : second } : null;
  if (command !== "category" || second === undefined) return null;
  if (first === "create") return others.length ? null : { kind: "create", name: second };
  if (first === "rename") return others.length === 1 ? { kind: "rename", category: second, name: others[0] ?? "" } : null;
  return first === "order" ? { kind: "order", categories: [second, ...others] } : null;
}

function lookOf([bot, ...options]: readonly string[]): TeamAction | null {
  const pairs = Array.from({ length: Math.ceil(options.length / 2) }, (_pair, index) => [options[index * 2] ?? "", options[index * 2 + 1] ?? ""] as const);
  const given = new Map(pairs);
  const [version, chosenClass, color] = ["--version", "--class", "--color"].map((option) => given.get(option));
  const isWhole = given.size === pairs.length && pairs.every(([option, value]) => ["--version", "--class", "--color"].includes(option) && value !== "");
  if (!bot || !isWhole || !isVersion(version) || (chosenClass ?? color) === undefined) return null;
  return { kind: "chooseLook", bot, version: Number(version), ...(chosenClass !== undefined && { class: chosenClass }), ...(color !== undefined && { color }) };
}

function leadOf([bot, lead, option, version, ...others]: readonly string[]): TeamAction | null {
  if (!bot || !lead || option !== "--version" || !isVersion(version) || others.length) return null;
  return { kind: "chooseLead", bot, version: Number(version), lead: lead === "--none" ? null : lead };
}

export function teamActionOf(words: readonly string[]): TeamAction | null {
  const [command, bot, option, version, description, ...others] = words;
  if (command === "show") return bot === undefined ? { kind: "showTeam" } : null;
  if (command === "describe") return bot && option === "--version" && isVersion(version) && description !== undefined && !others.length ? { kind: "describeBot", bot, version: Number(version), description } : null;
  if (command === "look") return lookOf(words.slice(1));
  if (command === "lead") return leadOf(words.slice(1));
  const change = words.at(-2) === "--version" && isVersion(words.at(-1)) ? categoryChangeOf(words.slice(0, -2)) : null;
  return change && { kind: "changeCategories", version: Number(words.at(-1)), change };
}

export function teamText(answer: Extract<CommandAnswer, { readonly kind: "team" | "botDescribed" | "lookChosen" | "leadChosen" | "categoriesChanged" }>): string {
  if (answer.kind === "botDescribed") return `The description of ${answer.bot} is saved. Its version is ${answer.version}. The user sees the change, and can undo it.`;
  if (answer.kind === "lookChosen") return `The look of ${answer.bot} is saved. Its version is ${answer.version}. The user sees the change, and can undo it.`;
  if (answer.kind === "leadChosen") return `The lead of ${answer.bot} is saved. Its version is ${answer.version}. The user sees the change, and can undo it.`;
  if (answer.kind === "categoriesChanged") return `The categories are saved. Their version is ${answer.version}. The user sees the change, and can undo it.`;
  const bots = answer.bots.map(({ name, category, description, version, look, lead, isCaller }) => `${name}${isCaller ? " (you)" : ""}  version ${version}  ${category === null ? "without a category" : `in "${category}"`}  look version ${look.version}, class ${look.class ?? "not chosen"}, color ${look.color ?? "not chosen"}  lead version ${lead.version}, ${lead.name === null ? "answers to the user" : `led by ${lead.name}`}  ${description.replaceAll(/\s+/g, " ") || "(no description)"}`);
  return [`Categories, version ${answer.categoriesVersion}: ${answer.categories.map((name) => `"${name}"`).join(", ") || "none"}`, `Classes: ${answer.classes.join(", ")}`, `Colors: ${answer.colors.join(", ")}`, ...bots].join("\n");
}
