import type { CommandAnswer, TeamAction } from "../../contract/command.ts";

export const teamUsage = `Usage:
  guild team show
  guild team describe BOT --version VERSION "TEXT"

show gives the description of each bot of the project, and its version.
describe changes what the other bots read about BOT. It needs the permission to organize the team, which only the user gives, on the page. VERSION is the one that show gave.
`;

export function teamActionOf([command, bot, option, version, description, ...others]: readonly string[]): TeamAction | null {
  if (command === "show") return bot === undefined ? { kind: "showTeam" } : null;
  if (command !== "describe" || !bot || option !== "--version" || !/^[1-9]\d{0,14}$/.test(version ?? "") || description === undefined || others.length) return null;
  return { kind: "describeBot", bot, version: Number(version), description };
}

export function teamText(answer: Extract<CommandAnswer, { readonly kind: "team" | "botDescribed" }>): string {
  if (answer.kind === "botDescribed") return `The description of ${answer.bot} is saved. Its version is ${answer.version}. The user sees the change, and can undo it.`;
  return answer.bots.map(({ name, description, version, isCaller }) => `${name}${isCaller ? " (you)" : ""}  version ${version}  ${description.replaceAll(/\s+/g, " ") || "(no description)"}`).join("\n");
}
