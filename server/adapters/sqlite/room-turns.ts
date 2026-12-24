import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { DeliveryState } from "../../core/ports/deliveries.ts";
import type { RoomTurnsStore, TurnCall } from "../../core/ports/room-turns.ts";

const oldestCalls = `select delivery.id as delivery, delivery.bot, case delivery.state when 'waiting' then (
    select min(mention.message) from mention join message on message.id = mention.message where mention.bot = delivery.bot and mention.waits = 1 and message.room = delivery.room
  ) else (select min(message) from mention where carried_by = delivery.id and waits = 0) end as message
  from delivery indexed by delivery_open where delivery.ended_ms is null and delivery.room is not null`;

const turnCallOf = (row: Readonly<Record<string, SQLOutputValue>>): TurnCall => ({
  bot: Number(row["bot"]),
  state: typeof row["state"] === "string" ? (row["state"] as DeliveryState) : null,
  endedAtMilliseconds: typeof row["ended_ms"] === "number" ? row["ended_ms"] : null,
  isOldestOfDelivery: row["is_oldest"] === 1,
  isBotOn: row["is_on"] === 1,
  isBotHeld: row["held"] !== null,
  isInAnotherTurn: row["is_in_another"] === 1,
});

export function createRoomTurnsStore(database: DatabaseSync): RoomTurnsStore {
  return {
    turnMessages: () => {
      const rows = database.prepare(
        `with oldest as materialized (${oldestCalls})
          select message.id, message.room, message.created_ms, mention.bot, bot.is_on, session.held, carrier.ended_ms,
          case mention.waits when 1 then 'waiting' else carrier.state end as state,
          exists (select 1 from oldest where oldest.message = message.id and oldest.bot = mention.bot) as is_oldest,
          exists (select 1 from delivery as other where other.bot = mention.bot and other.ended_ms is null and other.state <> 'waiting' and other.id is not carrier.id) as is_in_another
          from (select distinct message from oldest) as turn join message on message.id = turn.message join mention on mention.message = message.id
          join bot on bot.id = mention.bot left join session on session.bot = bot.id and session.ended_ms is null
          left join delivery as carrier on carrier.id = mention.carried_by
          order by message.id, mention.position`,
      ).all();
      return [...Map.groupBy(rows, ({ id }) => Number(id))].map(([message, calls]) => ({
        room: Number(calls[0]?.["room"]),
        message,
        writtenAtMilliseconds: Number(calls[0]?.["created_ms"]),
        calls: calls.map(turnCallOf),
      }));
    },
  };
}
