import type { BotMemoryAnswer, MemoryFileView } from "../../contract/bot-memory.ts";
import type { Ask } from "../connection.ts";

export async function memoryOfBot(ask: Ask, bot: number): Promise<BotMemoryAnswer | null> {
  const response = await ask(`/api/team/bots/${bot}/memory`).catch(() => null);
  return response?.ok ? ((await response.json()) as BotMemoryAnswer) : null;
}

// Rounded down, so a number never reaches the limit before the memory is large. A file with a few bytes is never 0 KB.
const sizeText = (file: MemoryFileView): string => {
  if (file.kind === "sized") return `${file.bytes && Math.max(1, Math.floor(file.bytes / 1024))} KB`;
  return file.kind === "missing" ? "none" : "not known";
};

export const memoryText = ({ files, isLarge }: BotMemoryAnswer): string => `${files.map((file) => `${file.name} ${sizeText(file)}`).join(", ")}${isLarge ? ". Large" : ""}`;
