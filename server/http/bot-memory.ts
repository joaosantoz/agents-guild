import type { BotMemoryAnswer } from "../../contract/bot-memory.ts";
import { type FileSizes, memoryOf } from "../core/team/bot-memory.ts";
import type { Route } from "./routes.ts";
import { botNotFound, wholeNumber } from "./team.ts";

export const botMemoryRoute = (files: FileSizes, bots: () => readonly { readonly id: number; readonly folder: string }[]): Route => ({
  method: "GET",
  pattern: "/api/team/bots/:id/memory",
  answer: async ({ parameters: { id = "" } }) => {
    const bot = wholeNumber.test(id) ? bots().find((one) => one.id === Number(id)) : undefined;
    return bot ? { status: 200, body: (await memoryOf(files, bot.folder)) satisfies BotMemoryAnswer } : botNotFound;
  },
});
