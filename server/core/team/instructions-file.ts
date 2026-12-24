import { cleaned } from "./text.ts";

export const instructionsFile = "AGENTS.md";
export const unreadAtStart = "unread";

export function instructionsPartOf(folder: string): string {
  const path = cleaned(`${folder}/${instructionsFile}`).replaceAll(/\s+/g, " ");
  return `<guild-instructions>Your instructions in '${path}' changed after you read them. Read the whole file again before you go on. What it says now holds from now on.</guild-instructions>\n`;
}
