import type { DatabaseSync } from "node:sqlite";
import type { CheckStore, SavedCheck } from "../../core/ports/card-checks.ts";
import { placeInHistory } from "./history.ts";
import { inTransaction } from "./rows.ts";

const { afterChange, step } = placeInHistory("?1");
const wanted = { card: "card_check.id = (select max(id) from card_check where card = ?)", id: "card_check.id = ?" } as const;

export function checkOf(database: DatabaseSync, value: number, by: keyof typeof wanted = "card"): SavedCheck | null {
  const row = database.prepare(`select card_check.*, card_check.team = team.id and card_check.team_folder is team.folder as is_of_this_team from card_check, team where ${wanted[by]}`).get(value);
  if (!row || row["command"] === null) return null;
  return {
    id: Number(row["id"]),
    command: String(row["command"]),
    folder: String(row["folder"]),
    folderIdentity: String(row["folder_identity"]),
    allowsWorktree: row["allows_worktree"] === 1,
    isOfThisTeam: row["is_of_this_team"] === 1,
    createdAtMilliseconds: Number(row["created_ms"]),
  };
}

export function createCheckStore(database: DatabaseSync): CheckStore {
  return {
    save: ({ project, number }, seen, check, nowMilliseconds) =>
      inTransaction(database, () => {
        const card = database.prepare("select id from card where project = ? and number = ? and removed_ms is null").get(project, number)?.["id"];
        if (typeof card !== "number") return "cardNotFound";
        if ((checkOf(database, card)?.id ?? null) !== seen) return "checkChanged";
        database
          .prepare(
            `insert into card_check (card, project, command, folder, folder_identity, allows_worktree, team, team_folder, after_change, step, created_ms)
            select ?1, ?2, ?3, ?4, ?5, ?6, team.id, team.folder, ${afterChange}, ${step}, ?7 from team`,
          )
          .run(card, project, check?.command ?? null, check?.folder ?? null, check?.folderIdentity ?? null, Number(check?.allowsWorktree ?? false), nowMilliseconds);
        return "saved";
      }),
  };
}
