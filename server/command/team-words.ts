import type { CategoryChangeAction, CommandAnswer, TeamAction } from "../../contract/command.ts";

export const teamUsage = `Usage:
  guild team show
  guild team describe BOT --version VERSION "TEXT"
  guild team move BOT "CATEGORY" --version VERSION
  guild team move BOT --none --version VERSION
  guild team category create "NAME" --version VERSION
  guild team category rename "CATEGORY" "NAME" --version VERSION
  guild team category order "CATEGORY" "CATEGORY" --version VERSION

show gives the categories of the project in their order, and the description of each bot, with their versions.
The others need the permission to organize the team, which only the user gives, on the page.
describe changes what the other bots read about BOT. Its VERSION is the one of the description. The others use the version of the categories.
order takes the name of every category.
`;

const isVersion = (word: string | undefined): boolean => /^[1-9]\d{0,14}$/.test(word ?? "");

function categoryChangeOf([command, first, second, ...others]: readonly string[]): CategoryChangeAction | null {
  if (command === "move") return first && second !== undefined && !others.length ? { kind: "move", bot: first, category: second === "--none" ? null : second } : null;
  if (command !== "category" || second === undefined) return null;
  if (first === "create") return others.length ? null : { kind: "create", name: second };
  if (first === "rename") return others.length === 1 ? { kind: "rename", category: second, name: others[0] ?? "" } : null;
  return first === "order" ? { kind: "order", categories: [second, ...others] } : null;
}

export function teamActionOf(words: readonly string[]): TeamAction | null {
  const [command, bot, option, version, description, ...others] = words;
  if (command === "show") return bot === undefined ? { kind: "showTeam" } : null;
  if (command === "describe") return bot && option === "--version" && isVersion(version) && description !== undefined && !others.length ? { kind: "describeBot", bot, version: Number(version), description } : null;
  const change = words.at(-2) === "--version" && isVersion(words.at(-1)) ? categoryChangeOf(words.slice(0, -2)) : null;
  return change && { kind: "changeCategories", version: Number(words.at(-1)), change };
}

export function teamText(answer: Extract<CommandAnswer, { readonly kind: "team" | "botDescribed" | "categoriesChanged" }>): string {
  if (answer.kind === "botDescribed") return `The description of ${answer.bot} is saved. Its version is ${answer.version}. The user sees the change, and can undo it.`;
  if (answer.kind === "categoriesChanged") return `The categories are saved. Their version is ${answer.version}. The user sees the change, and can undo it.`;
  const bots = answer.bots.map(({ name, category, description, version, isCaller }) => `${name}${isCaller ? " (you)" : ""}  version ${version}  ${category === null ? "without a category" : `in "${category}"`}  ${description.replaceAll(/\s+/g, " ") || "(no description)"}`);
  return [`Categories, version ${answer.categoriesVersion}: ${answer.categories.map((name) => `"${name}"`).join(", ") || "none"}`, ...bots].join("\n");
}
