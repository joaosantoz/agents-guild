import { inShell } from "./command-file.ts";
import { cleaned } from "./text.ts";
import type { ToldCommand } from "../ports/sessions.ts";

// It has to be the same in each opening: a change in it is told again to every conversation.
export const commandTextOf = (name: string, command: string): string =>
  `You are ${cleaned(name).replaceAll(/\s+/g, " ").trim()}, a bot of a team. To write to another bot and to use the team, run ${inShell(command)}. Without options it lists what it does.`;

export type CommandView = { readonly kind: "given" | "ownOption"; readonly text: string } | { readonly kind: "inInstructions" };

// The bot didn't receive this text, so it isn't saved: it has the name and the path of now, for the user to put in the instructions.
export function commandViewOf(told: ToldCommand | null, name: string, command: string): CommandView | null {
  if (told === null || told.kind === "given") return told;
  return told.kind === "ownOption" ? { kind: "ownOption", text: commandTextOf(name, command) } : { kind: "inInstructions" };
}

export const commandPartOf = (text: string): string => `<guild-command>${cleaned(text)}</guild-command>\n`;

const goesOnBefore = /[\p{L}\p{N}_./~-]$/u;
const goesOnAfter = /^(?:[\p{L}\p{N}_/~-]|\.[\p{L}\p{N}])/u;

// Another path can end or begin with this one, such as the one of a team that moved to a folder inside the old place.
function hasWhole(instructions: string, path: string): boolean {
  const around = instructions.split(path);
  return around.slice(1).some((after, index) => !goesOnBefore.test(around[index] ?? "") && !goesOnAfter.test(after));
}

export const hasCommand = (instructions: string | null, command: string): boolean => instructions !== null && [command, inShell(command)].some((path) => hasWhole(instructions, path));
