import type { CategoryChangeAction, TeamAction } from "../../contract/command.ts";

type Fields = Readonly<Record<string, unknown>>;

function categoryChangeOf({ kind, bot, category, name, categories }: Fields): CategoryChangeAction | null {
  if (kind === "move") return typeof bot === "string" && (category === null || typeof category === "string") ? { kind, bot, category } : null;
  if (kind === "create") return typeof name === "string" ? { kind, name } : null;
  if (kind === "rename") return typeof category === "string" && typeof name === "string" ? { kind, category, name } : null;
  return kind === "order" && Array.isArray(categories) && categories.every((each) => typeof each === "string") ? { kind, categories } : null;
}

export function teamActionOf({ kind, bot, version, description, change, class: chosenClass, color, lead }: Fields): TeamAction | null {
  if (kind === "showTeam") return { kind };
  if (!Number.isSafeInteger(version) || Number(version) < 1) return null;
  if (kind === "describeBot") return typeof bot === "string" && typeof description === "string" ? { kind, bot, version: Number(version), description } : null;
  if (kind === "chooseLead") return typeof bot === "string" && (lead === null || typeof lead === "string") ? { kind, bot, version: Number(version), lead } : null;
  if (kind === "chooseLook") return typeof bot === "string" && [chosenClass, color].every((name) => name === undefined || typeof name === "string") && (chosenClass ?? color) !== undefined ? { kind, bot, version: Number(version), ...(typeof chosenClass === "string" && { class: chosenClass }), ...(typeof color === "string" && { color }) } : null;
  const asked = kind === "changeCategories" && typeof change === "object" && change !== null ? categoryChangeOf({ ...change }) : null;
  return asked && { kind: "changeCategories", version: Number(version), change: asked };
}
