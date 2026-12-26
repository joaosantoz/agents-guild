import type { TeamView } from "../../contract/team.ts";

export type Part = "appearance" | "messages" | "browsers";
export const partNames: Readonly<Record<Part, string>> = { appearance: "Appearance", messages: "Messages", browsers: "Browsers" };

type Projects = TeamView["projects"];

// An older server doesn't have this choice.
export const withMessageChoice = (projects: Projects): Projects => projects.filter(({ sendsDuringWork }) => sendsDuringWork !== undefined);

export const partsFor = (projects: Projects, hasBrowsers: boolean): readonly Part[] => ["appearance", ...(withMessageChoice(projects).length ? (["messages"] as const) : []), ...(hasBrowsers ? (["browsers"] as const) : [])];

export const forWhomText = (projects: Projects): string => `For everybody who opens ${projects.length === 1 ? `the project ${projects[0]?.name}` : "each project"}.`;

const steps: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

// The part that a key leads to, or null for a key that isn't of the list of parts.
export function partAfter(parts: readonly Part[], present: Part, key: string): Part | null {
  if (key === "Home") return parts[0] ?? null;
  if (key === "End") return parts.at(-1) ?? null;
  const step = steps[key];
  return step === undefined ? null : (parts[(parts.indexOf(present) + step + parts.length) % parts.length] ?? null);
}
