import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { AwayStore, EndedRun, HoursStore, Presence } from "../../core/ports/away.ts";
import { inTransaction } from "./rows.ts";

const kinds: Readonly<Record<string, EndedRun["kind"]>> = { done: "done", failed: "failed", "not finished": "notFinished", interrupted: "interrupted", "came back": "cameBack" };

export function createHoursStore(database: DatabaseSync): HoursStore {
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);
  return {
    save: (extended, begun, nowMilliseconds) =>
      inTransaction(database, () => {
        extended.forEach((id) => run("update work_piece set last_ms = ? where id = ?", nowMilliseconds, id));
        return begun.map((bot) => Number(run("insert into work_piece (bot, began_ms, last_ms) values (?1, ?2, ?2)", bot, nowMilliseconds).lastInsertRowid));
      }),
    removeBefore: (milliseconds) => void run("delete from work_piece where last_ms < ?", milliseconds),
  };
}

export function createAwayStore(database: DatabaseSync): AwayStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);

  function presence(): Presence | null {
    const row = one("select * from presence");
    if (!row) return null;
    const absence = row["away_began_ms"] === null ? null : { beganAtMilliseconds: Number(row["away_began_ms"]), endedAtMilliseconds: Number(row["away_ended_ms"]) };
    return { lastActionAtMilliseconds: Number(row["last_action_ms"]), absence };
  }

  return {
    presence,
    savePresence: (decide) =>
      inTransaction(database, () => {
        const next = decide(presence());
        database.prepare("insert or replace into presence (only_row, last_action_ms, away_began_ms, away_ended_ms) values (1, ?, ?, ?)")
          .run(next.lastActionAtMilliseconds, next.absence?.beganAtMilliseconds ?? null, next.absence?.endedAtMilliseconds ?? null);
        return next;
      }),
    pieces: (from, to) =>
      all("select bot, began_ms, last_ms from work_piece where last_ms >= ? and began_ms <= ? order by began_ms, id", from, to)
        .map((row) => ({ bot: row["bot"] === null ? null : Number(row["bot"]), beganAtMilliseconds: Number(row["began_ms"]), endedAtMilliseconds: Number(row["last_ms"]) })),
    runs: (from, to) =>
      all(
        `with happened as (
          select card, bot, state as kind, coalesce(result_text, reason) as text, ended_ms as at_ms from card_run
            where ended_ms between ?1 and ?2 and is_wait = 0 and (state = 'done' or (state in ('failed', 'not finished', 'interrupted') and ended_by <> 'user'))
          union all
          select card_change.card, card.bot, 'came back', card_change.reason, card_change.created_ms from card_change join card on card.id = card_change.card
            where card_change.field = 'place' and card_change.previous = 'done' and card_change.created_ms between ?1 and ?2
        )
        select happened.*, card.project, card.number, card.title,
          (select max(later.ended_ms) from card_run as later where later.card = happened.card and later.state = 'done' and later.ended_ms > happened.at_ms) as later_ms
        from happened join card on card.id = happened.card where card.removed_ms is null and happened.bot is not null order by happened.at_ms, happened.card`,
        from, to,
      ).flatMap((row) => {
        const kind = kinds[String(row["kind"])];
        return kind === undefined ? [] : [{
          kind, bot: Number(row["bot"]), card: Number(row["card"]), project: Number(row["project"]), number: Number(row["number"]), title: String(row["title"]),
          text: row["text"] === null ? null : String(row["text"]), atMilliseconds: Number(row["at_ms"]), endedLaterAtMilliseconds: row["later_ms"] === null ? null : Number(row["later_ms"]),
        }];
      }),
    bots: (to) => all("select id from bot where removed_ms is null and removing_ms is null and created_ms <= ? order by id", to).map((row) => Number(row["id"])),
    archived: () => new Set(all("select id from bot where archived_ms is not null").map(({ id }) => Number(id))),
    hadWork: (bot, milliseconds) =>
      one(
        `select 1 where exists (select 1 from card_run where bot = ?1 and started_ms <= ?2 and ended_ms is null)
          or exists (select 1 from card_run where bot = ?1 and started_ms <= ?2 and ended_ms > ?2)
          or exists (select 1 from delivery join message on message.id = delivery.message where delivery.bot = ?1 and delivery.ended_ms is null and message.created_ms <= ?2)
          or exists (select 1 from delivery join message on message.id = delivery.message where delivery.bot = ?1 and delivery.ended_ms > ?2 and message.created_ms <= ?2)
          or exists (select 1 from own_reminder where bot = ?1 and set_ms <= ?2 and coalesce(sent_ms, cancelled_ms, ?2 + 1) > ?2)`,
        bot, milliseconds,
      ) !== undefined,
  };
}
