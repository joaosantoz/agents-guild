import type { DatabaseSync } from "node:sqlite";
import type { BoardPageStore } from "../../core/ports/board-page.ts";

export function createBoardPageStore(database: DatabaseSync): BoardPageStore {
  const inDone = "from card where card.project = ?1 and card.place = 'done' and card.removed_ms is null";
  const newest = database.prepare(`select card.number ${inDone} order by (select max(id) from card_change where card_change.card = card.id and card_change.field = 'place') desc limit ?2`);
  const count = database.prepare(`select count(*) as count ${inDone}`);

  return {
    revision: () => {
      const writes = database
        .prepare("select (select coalesce(max(id), 0) from card_change) + (select coalesce(max(id), 0) from card_epic_change) + (select coalesce(sum(version), 0) from epic) + (select coalesce(sum(version), 0) from card_run) + (select coalesce(max(id), 0) from card_check) + (select coalesce(max(id), 0) from card_wait_change) + (select coalesce(max(id), 0) from done_confirmation) + (select coalesce(max(id), 0) from pull_request_action) + (select coalesce(sum(version), 0) from card_conflict) + (select coalesce(sum(version), 0) from check_run) + (select coalesce(max(id), 0) + count(settled_ms) from card_result) + (select count(*) from bot where removed_ms is not null) + (select coalesce(sum(version), 0) from pull_request_look) as count")
        .get()?.["count"];
      const permissions = database.prepare("select name, bot from permission order by name, bot").all().map((row) => `${row["name"]} ${row["bot"]}`);
      return `${Number(writes)}:${permissions.join(",")}`;
    },

    doneNewest: (project, limit) => ({
      numbers: newest.all(project, limit).map((row) => Number(row["number"])),
      count: Number(count.get(project)?.["count"]),
    }),

    removedBots: (ids) =>
      database
        .prepare("select id, name from bot where id in (select value from json_each(?)) and removed_ms is not null order by id")
        .all(JSON.stringify(ids))
        .map((row) => ({ id: Number(row["id"]), name: String(row["name"]) })),
  };
}
