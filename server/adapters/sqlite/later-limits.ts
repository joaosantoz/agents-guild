import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { AtLimit, Delivery } from "../../core/ports/deliveries.ts";
import type { LimitedTurn } from "../../core/ports/later-texts.ts";
import { limitColumns, savedLimitOf, valuesOfLimit } from "./usage-limits.ts";

export type LaterLimits = {
  // Says if this refusal is newer than the saved one. An older one changes nothing.
  readonly refused: (bot: number, turn: LimitedTurn) => boolean;
  readonly of: (bot: number) => AtLimit | null;
  readonly all: () => readonly AtLimit[];
  readonly save: (bot: number, delivery: Delivery) => void;
  // A bot that receives a message opened well after the close, so a later end of its terminal is an ordinary one.
  readonly received: (bot: number) => void;
};

// The work still waits for the turn to go on, or the app is closing the question. A Stop after the refusal holds it.
const waiting = `select later_limit.*, exists (select 1 from session where session.id = later_limit.session and held is not null)
    or exists (select 1 from turn_stop where turn_stop.bot = later_limit.bot and turn_stop.asked_ms >= later_limit.limit_refused_ms) as is_held,
    (select json_group_array(key) from left_work where left_work.delivery = later_limit.delivery) as works
  from later_limit where not exists (select 1 from delivery where delivery.bot = later_limit.bot and ended_ms is null and state <> 'waiting')
    and ((limit_closing = 'closing' and session = limit_closes) or exists (select 1 from left_work join delivery on delivery.id = left_work.delivery
      where delivery.bot = later_limit.bot and left_work.done_ms is null and left_work.refused_ms = later_limit.limit_refused_ms))`;

export function createLaterLimits(database: DatabaseSync, deliveryWith: (id: number) => Delivery | undefined): LaterLimits {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).changes);

  // It has the form of a delivery that waits at a limit, so the same rules decide when the bot goes on.
  const atLimitIn = (row: (ReturnType<typeof all>)[number]): readonly AtLimit[] => {
    const [delivery, limit] = [deliveryWith(Number(row["delivery"])), savedLimitOf(row)];
    if (!delivery || !limit) return [];
    const retries = { tries: 0, nextAtMilliseconds: limit.refusedAtMilliseconds, permanentFailures: 0, unknownSinceMilliseconds: null };
    const session = typeof row["session"] === "number" ? row["session"] : null;
    return [{
      bot: Number(row["bot"]),
      delivery: { ...delivery, room: null, author: { kind: "app" }, state: "arrived", session, reason: null, endedAtMilliseconds: null, retries, limit },
      isHeld: row["is_held"] === 1,
      later: { works: JSON.parse(String(row["works"])) as readonly string[] },
    }];
  };

  return {
    refused: (bot, { delivery, works, limit: { of, model, untilMilliseconds }, refusedAtMilliseconds }) => {
      write("update left_work set refused_ms = ?1 where delivery = ?2 and done_ms is null and refused_ms is not ?1 and key in (select value from json_each(?3))", refusedAtMilliseconds, delivery, JSON.stringify(works));
      return write(
        `insert into later_limit (bot, delivery, session, limit_of, limit_model, limit_until_ms, limit_since_ms, limit_refused_ms, limit_next)
          values (?1, ?2, (select id from session where bot = ?1 and ended_ms is null), ?3, ?4, ?5, ?6, ?6, 'hour')
          on conflict do update set delivery = excluded.delivery, session = excluded.session, limit_of = excluded.limit_of, limit_model = excluded.limit_model, limit_until_ms = excluded.limit_until_ms,
            limit_since_ms = excluded.limit_since_ms, limit_refused_ms = excluded.limit_refused_ms, limit_next = 'hour', limit_closes = null, limit_closing = null
          where excluded.limit_refused_ms > later_limit.limit_refused_ms`,
        bot, delivery, of, model, untilMilliseconds, refusedAtMilliseconds,
      ) > 0;
    },

    of: (bot) => all(`${waiting} and later_limit.bot = ?`, bot).flatMap(atLimitIn)[0] ?? null,

    all: () => all(`${waiting} order by later_limit.bot`).flatMap(atLimitIn),

    save: (bot, delivery) => void write(`update later_limit set session = ?, ${limitColumns} where bot = ?`, delivery.session, ...valuesOfLimit(delivery), bot),

    received: (bot) => void write("update later_limit set session = (select id from session where bot = ?1 and ended_ms is null) where bot = ?1 and limit_closing = 'closing' and session = limit_closes", bot),
  };
}
