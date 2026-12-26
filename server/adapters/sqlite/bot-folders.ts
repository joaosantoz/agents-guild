import type { DatabaseSync } from "node:sqlite";
import type { BotFolderStore, FolderAsked, FolderChange, FolderRefusal, Moving } from "../../core/ports/bot-folders.ts";
import { checkOf } from "./card-checks.ts";
import { folderFor } from "./creations.ts";
import { laterTextsBeingRead } from "./later-texts.ts";
import { waitingResults } from "./results.ts";
import { inTransaction } from "./rows.ts";

// Why something of the bot can't change now, although it is off or being turned off.
// With `asking`, a model that was chosen for the next start stops nothing.
export function busyBecause(database: DatabaseSync, bot: number, from: "waiting" | "asking" = "waiting") {
  const one = (sql: string) => database.prepare(sql).get(bot);
  const saved = one("select is_on, removing_ms from bot where id = ? and removed_ms is null");
  if (!saved) return "notFound";
  if (saved["removing_ms"] !== null) return "beingRemoved";
  if (one(`select 1 from model_change where bot = ? and ended_ms is null${from === "asking" ? " and state <> 'waiting'" : ""}`)) return "modelChanging";
  if (saved["is_on"] === 1) return "botIsOn";
  if (one("select 1 from session where bot = ? and ended_ms is null")) return "stillClosing";
  if (one("select 1 from delivery where bot = ? and state = 'sending'")) return "messageBeingSent";
  const isRead = [...waitingResults(database), ...laterTextsBeingRead(database)].some((wait) => wait.bot === bot);
  return isRead ? "turnBeingRead" : null;
}

export function createBotFolderStore(database: DatabaseSync, teamFolder: string): BotFolderStore {
  const one = (sql: string, bot: number) => database.prepare(sql).get(bot);

  function look({ bot, folder, reusesFolder }: FolderAsked, together: readonly Moving[] = []): ReturnType<BotFolderStore["look"]> {
    const busy = busyBecause(database, bot);
    if (busy) return { kind: busy };
    const found = folderFor(database, teamFolder, { folder, reusesFolder, bot, together });
    if (found.kind !== "possible") return found;
    return one("select folder from bot where id = ?", bot)?.["folder"] === found.folder ? { kind: "sameFolder" } : found;
  }

  function refusalOf({ from, ...asked }: FolderChange, together: readonly Moving[]): FolderRefusal | { readonly kind: "folderChanged" } | null {
    const looked = look(asked, together);
    if (looked.kind !== "possible") return looked;
    // The user confirmed this real path, so a link that changed since then isn't followed.
    return looked.folder === asked.folder && one("select folder from bot where id = ?", asked.bot)?.["folder"] === from ? null : { kind: "folderChanged" };
  }

  return {
    look,

    change: (changes) =>
      inTransaction(database, () => {
        for (const change of changes) {
          const refusal = refusalOf(change, changes);
          if (refusal) return { ...refusal, bot: change.bot };
        }
        // Two bots can trade folders, and no two may have the same one in the middle.
        changes.forEach(({ bot }) => database.prepare("update bot set folder = 'moving ' || id where id = ?").run(bot));
        changes.forEach(({ bot, folder, losesConversation }) => {
          database.prepare("update bot set folder = ? where id = ?").run(folder, bot);
          if (losesConversation) database.prepare("update bot set conversations_after = (select max(id) from session where bot = ?1) where id = ?1").run(bot);
        });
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
