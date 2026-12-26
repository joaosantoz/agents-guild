import type { DatabaseSync } from "node:sqlite";
import type { PullRequestLook, PullRequestLookStore } from "../../core/ports/pull-request-looks.ts";
import { inTransaction } from "./rows.ts";

type Rules = { readonly tellBots: (bots: readonly number[], text: string, nowMilliseconds: number) => void };

const lookOf = (value: unknown): PullRequestLook | null => (typeof value === "string" ? JSON.parse(value) : null);

export function createPullRequestLookStore(database: DatabaseSync, { tellBots }: Rules): PullRequestLookStore {
  return {
    open: () =>
      database
        .prepare(
          `with told as (
              select action.link, max(action.id) as last, max(case action.action when 'opened' then action.id end) as opened
              from pull_request_action as action join card on card.id = action.card where card.removed_ms is null group by action.link
            )
            select told.link, told.last, bot.id as author, seen.look from told
              join pull_request_action as last on last.id = told.last
              left join pull_request_action as opened on opened.id = told.opened
              left join bot on bot.id = opened.bot and bot.removed_ms is null and bot.removing_ms is null
              left join pull_request_look as seen on seen.link = told.link
            where last.action <> 'merged' and (seen.closed_after is null or told.opened > seen.closed_after) order by told.last`,
        )
        .all()
        .map((row) => ({ link: String(row["link"]), author: typeof row["author"] === "number" ? row["author"] : null, lastAction: Number(row["last"]), look: lookOf(row["look"]) })),

    save: (link, look, notices, nowMilliseconds) =>
      inTransaction(database, () => {
        database
          .prepare(
            `insert into pull_request_look (link, look, read_ms) values (?1, ?2, ?3)
              on conflict (link) do update set version = version + (look is not excluded.look or closed_after is not null), look = excluded.look, read_ms = excluded.read_ms, closed_after = null`,
          )
          .run(link, JSON.stringify(look), nowMilliseconds);
        notices?.texts.forEach((text) => tellBots([notices.bot], text, nowMilliseconds));
      }),

    close: (link, lastAction) =>
      void database
        .prepare(
          `insert into pull_request_look (link, closed_after) values (?, ?)
            on conflict (link) do update set closed_after = excluded.closed_after, look = null, read_ms = null, version = version + 1`,
        )
        .run(link, lastAction),

    seen: (link) => {
      const row = database.prepare("select look, read_ms from pull_request_look where link = ?").get(link);
      const look = lookOf(row?.["look"]);
      return look && { look, readAtMilliseconds: Number(row?.["read_ms"]) };
    },
  };
}
