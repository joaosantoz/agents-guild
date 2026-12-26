import type { ModelAction } from "../../contract/command.ts";

export function modelActionOf({ kind, bot, model, effort, reason, replacesUser }: Readonly<Record<string, unknown>>): ModelAction | null {
  if (typeof bot !== "string") return null;
  if (kind === "showModels") return { kind, bot };
  const isChange = kind === "changeModel" && typeof model === "string" && typeof effort === "string" && typeof reason === "string" && typeof replacesUser === "boolean";
  return isChange ? { kind, bot, model, effort, reason, replacesUser } : null;
}
