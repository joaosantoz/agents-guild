import type { DatabaseSync } from "node:sqlite";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import type { TurnStopStore } from "../../core/ports/turn-stops.ts";

export function createTurnStopStore(database: DatabaseSync): TurnStopStore {
  return {
    save: ({ bot, session, askedAtMilliseconds }) =>
      void database
        .prepare("insert into turn_stop (bot, session, delivery, asked_ms) values (?1, ?2, (select id from delivery where session = ?2 and ended_ms is null and state <> 'waiting' order by id desc limit 1), ?3)")
        .run(bot, session, askedAtMilliseconds),
    wasAsked: (delivery) => database.prepare("select 1 from turn_stop where delivery = ?").get(delivery) !== undefined,
    find: (bot, from, to) => {
      const row = database
        .prepare(
          `select card.number as card from turn_stop left join delivery on delivery.id = turn_stop.delivery left join message on message.id = delivery.message
             left join card_run on card_run.id = message.run and (card_run.ended_ms is null or card_run.reason = ?) left join card on card.id = card_run.card
           where turn_stop.bot = ? and turn_stop.asked_ms between ? and ? order by turn_stop.id desc limit 1`,
        )
        .get(reasonTexts.stoppedByUser, bot, from, to);
      return row ? { card: row["card"] === null ? null : Number(row["card"]) } : null;
    },
  };
}
