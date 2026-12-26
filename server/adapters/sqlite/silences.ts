import type { DatabaseSync } from "node:sqlite";
import type { Doing } from "../../core/ports/background.ts";
import type { SilenceStore } from "../../core/ports/silences.ts";
import { inTransaction, isReadable } from "./rows.ts";

type Rules = { readonly tellBots: (bots: readonly number[], text: string, nowMilliseconds: number) => void };

const steps: readonly (Doing | "thinking")[] = ["thinking", "command", "reading", "editing", "searching", "web", "message", "tool"];

export function createSilenceStore(database: DatabaseSync, { tellBots }: Rules): SilenceStore {
  return {
    all: () =>
      database.prepare(`select bot, progress, since_ms, doing from silence where ${isReadable("bot", "since_ms")} order by bot`).all()
        .map((row) => ({ bot: Number(row["bot"]), progress: String(row["progress"]), sinceMilliseconds: Number(row["since_ms"]), doing: steps.find((step) => step === row["doing"]) ?? null })),

    cardOf: (bot) => {
      const row = database
        .prepare(
          `select card_run.started_by, bot.name, project.card_prefix, card.number from delivery join message on message.id = delivery.message join card_run on card_run.id = message.run
            join bot on bot.id = delivery.bot join bot as starter on starter.id = card_run.started_by join card on card.id = card_run.card join project on project.id = card_run.project
          where delivery.bot = ? and delivery.state = 'arrived' and delivery.ended_ms is null and card_run.ended_ms is null and card_run.started_by <> card_run.bot
            and starter.removed_ms is null and starter.removing_ms is null and starter.archived_ms is null order by delivery.id desc limit 1`,
        )
        .get(bot);
      return row ? { starter: Number(row["started_by"]), bot: String(row["name"]), card: `${row["card_prefix"]}-${row["number"]}` } : null;
    },

    save: ({ bot, progress, sinceMilliseconds, doing }, notice, nowMilliseconds) =>
      inTransaction(database, () => {
        database.prepare("insert or replace into silence (bot, progress, since_ms, doing) values (?, ?, ?, ?)").run(bot, progress, sinceMilliseconds, doing);
        if (notice) tellBots([notice.bot], notice.text, nowMilliseconds);
      }),

    forget: (bot) => void database.prepare("delete from silence where bot = ?").run(bot),
  };
}
