import type { DatabaseSync } from "node:sqlite";
import type { BotFolderStore, FolderAsked, FolderRefusal } from "../../core/ports/bot-folders.ts";
import { checkOf } from "./card-checks.ts";
import { folderFor } from "./creations.ts";
import { waitingLaterTexts } from "./later-texts.ts";
import { waitingResults } from "./results.ts";
import { inTransaction } from "./rows.ts";

export function createBotFolderStore(database: DatabaseSync, teamFolder: string): BotFolderStore {
  const one = (sql: string, bot: number) => database.prepare(sql).get(bot);

  function busyBecause(bot: number): FolderRefusal["kind"] | null {
    const saved = one("select is_on, removing_ms from bot where id = ? and removed_ms is null", bot);
    if (!saved) return "notFound";
    if (saved["removing_ms"] !== null) return "beingRemoved";
    if (one("select 1 from model_change where bot = ? and ended_ms is null", bot)) return "modelChanging";
    if (saved["is_on"] === 1) return "botIsOn";
    if (one("select 1 from session where bot = ? and ended_ms is null", bot)) return "stillClosing";
    if (one("select 1 from delivery where bot = ? and state = 'sending'", bot)) return "messageBeingSent";
    const isRead = [...waitingResults(database), ...waitingLaterTexts(database)].some((wait) => wait.bot === bot);
    return isRead ? "turnBeingRead" : null;
  }

  function look({ bot, folder, reusesFolder }: FolderAsked): ReturnType<BotFolderStore["look"]> {
    const busy = busyBecause(bot);
    if (busy) return { kind: busy };
    const found = folderFor(database, teamFolder, { folder, reusesFolder, bot });
    if (found.kind !== "possible") return found;
    return one("select folder from bot where id = ?", bot)?.["folder"] === found.folder ? { kind: "sameFolder" } : found;
  }

  return {
    look,

    change: ({ from, losesConversation, ...asked }) =>
      inTransaction(database, () => {
        const looked = look(asked);
        if (looked.kind !== "possible") return looked;
        // The user confirmed this real path, so a link that changed since then isn't followed.
        if (looked.folder !== asked.folder || one("select folder from bot where id = ?", asked.bot)?.["folder"] !== from) return { kind: "folderChanged" };
        database.prepare("update bot set folder = ? where id = ?").run(looked.folder, asked.bot);
        if (losesConversation) database.prepare("update bot set conversations_after = (select max(id) from session where bot = ?1) where id = ?1").run(asked.bot);
        return { kind: "changed" };
      }),

    checksOf: (bot) =>
      database
        .prepare("select card.id, card.number, project.card_prefix from card join project on project.id = card.project where card.bot = ? and card.removed_ms is null and card.place <> 'done' order by card.number")
        .all(bot)
        .flatMap((card) => {
          const check = checkOf(database, Number(card["id"]));
          return check ? [{ card: `${String(card["card_prefix"])}-${String(card["number"])}`, check }] : [];
        }),
  };
}
