import type { TeamAction } from "../../contract/command.ts";

export function teamActionOf({ kind, bot, version, description }: Readonly<Record<string, unknown>>): TeamAction | null {
  if (kind === "showTeam") return { kind };
  if (kind !== "describeBot" || typeof bot !== "string" || typeof description !== "string") return null;
  return Number.isSafeInteger(version) && Number(version) > 0 ? { kind, bot, version: Number(version), description } : null;
}
