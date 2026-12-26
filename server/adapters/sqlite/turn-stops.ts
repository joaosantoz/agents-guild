import type { DatabaseSync } from "node:sqlite";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import { lastOfRun } from "./results.ts";
import type { TurnStopStore } from "../../core/ports/turn-stops.ts";

const timeIn = (row: Readonly<Record<string, unknown>> | undefined): number | null => (typeof row?.["asked_ms"] === "number" ? row["asked_ms"] : null);

// A turn that no message began, as after a work in the background, belongs to the open run whose last message this session finished.
const waitingRun = `select card_run.id from card_run join delivery on delivery.id = ${lastOfRun()}
  where card_run.state = 'open' and delivery.session = ?1 and delivery.state = 'finished' order by delivery.ended_ms desc limit 1`;

export function createTurnStopStore(database: DatabaseSync): TurnStopStore {
  return {
    save: ({ bot, session, askedAtMilliseconds }) => {
      const active = database
        .prepare("select delivery.id, coalesce(message.run, (select max(id) from card_run where answered_in = delivery.id and state = 'open')) as run from delivery left join message on message.id = delivery.message where delivery.session = ? and delivery.ended_ms is null and delivery.state <> 'waiting' order by delivery.id desc limit 1")
        .get(session);
      const run = active ? active["run"] : database.prepare(waitingRun).get(session)?.["id"];
      database.prepare("insert into turn_stop (bot, session, delivery, run, asked_ms) values (?, ?, ?, ?, ?)").run(bot, session, active?.["id"] ?? null, run ?? null, askedAtMilliseconds);
    },
    lastOf: (delivery) => timeIn(database.prepare("select max(asked_ms) as asked_ms from turn_stop where delivery = ?").get(delivery)),
    find: (bot, from, to) => {
      const row = database
        .prepare(
          `select card.number as card from turn_stop left join card_run on card_run.id = turn_stop.run and (card_run.ended_ms is null or card_run.reason = ?) left join card on card.id = card_run.card
           where turn_stop.bot = ? and turn_stop.asked_ms between ? and ? order by turn_stop.id desc limit 1`,
        )
        .get(reasonTexts.stoppedByUser, bot, from, to);
      return row ? { card: row["card"] === null ? null : Number(row["card"]) } : null;
    },
  };
}
