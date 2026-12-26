import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { Author, DeliveryState } from "../../core/ports/deliveries.ts";
import type { RoomCall, RoomCalled, RoomLine, RoomTurnsStore } from "../../core/ports/room-turns.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

export type RoomTurnsReader = Pick<RoomTurnsStore, "roomLines" | "countingSince"> & { readonly roomLine: (room: number) => RoomLine };

const mostEnded = 20;
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);
const callColumns = "mention.message, mention.position, mention.passed_ms, coalesce(mention.made_ms, message.created_ms) as called_ms, message.author, message.author_bot from mention join message on message.id = mention.message";

function authorOf(row: Row): Author {
  if (row["author"] === "bot") return { kind: "bot", bot: Number(row["author_bot"]) };
  return { kind: row["author"] === "user" ? "user" : "app" };
}

const callOf = (row: Row): RoomCall => ({
  message: Number(row["message"]),
  author: authorOf(row),
  calledAtMilliseconds: Number(row["called_ms"]),
  position: Number(row["position"]),
  passedAtMilliseconds: numberOrNull(row["passed_ms"]),
});

export function createRoomTurnsStore(database: DatabaseSync): RoomTurnsReader {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);

  const callsOf = ({ id, bot, room, state }: Row) =>
    state === "waiting" ? all(`select ${callColumns} where mention.bot = ? and mention.waits = 1 and message.room = ?`, Number(bot), Number(room)) : all(`select ${callColumns} where mention.carried_by = ? and mention.waits = 0`, Number(id));

  const calledOf = (row: Row): RoomCalled => ({
    delivery: Number(row["id"]),
    bot: Number(row["bot"]),
    state: row["state"] as DeliveryState,
    calls: callsOf(row).map(callOf),
    sendingAtMilliseconds: numberOrNull(row["first_ms"]),
    isBotOn: row["is_on"] === 1,
    isBotHeld: row["held"] !== null,
    isInAnotherTurn: row["is_in_another"] === 1,
  });

  function roomLine(room: number): RoomLine {
    const called = all(
      `select delivery.id, delivery.bot, delivery.room, delivery.state, bot.is_on, session.held,
        (select min(sending_ms) from mark where delivery = delivery.id and refused_ms is null) as first_ms,
        exists (select 1 from delivery as other where other.bot = delivery.bot and other.id <> delivery.id and other.ended_ms is null and other.state <> 'waiting')
          or exists (select 1 from early_try where early_try.bot = delivery.bot and early_try.ended_ms is null) as is_in_another
        from delivery join bot on bot.id = delivery.bot left join session on session.bot = bot.id and session.ended_ms is null
        where delivery.room = ? and delivery.ended_ms is null order by delivery.id`,
      room,
    ).map(calledOf);
    const ended = all(
      `select ended_ms, (select min(sending_ms) from mark where delivery = delivery.id and refused_ms is null) as first_ms, (select min(passed_ms) from mention where carried_by = delivery.id) as passed_ms
        from delivery where room = ? and ended_ms is not null and session is not null order by ended_ms desc limit ${mostEnded}`,
      room,
    ).map((row) => ({ endedAtMilliseconds: Number(row["ended_ms"]), sendingAtMilliseconds: Number(row["first_ms"]), passedAtMilliseconds: numberOrNull(row["passed_ms"]) }));
    return {
      room,
      called,
      lastEndAtMilliseconds: ended.find(({ passedAtMilliseconds }) => passedAtMilliseconds === null)?.endedAtMilliseconds ?? null,
      lastPassAtMilliseconds: numberOrNull(all("select last_pass_ms from room where id = ?", room)[0]?.["last_pass_ms"]),
      lastLateTurn: ended.find(({ passedAtMilliseconds, sendingAtMilliseconds }) => passedAtMilliseconds !== null && passedAtMilliseconds <= sendingAtMilliseconds) ?? null,
    };
  }

  return {
    roomLine,
    roomLines: () => all("select distinct room from delivery indexed by delivery_open where ended_ms is null and room is not null order by room").map((row) => roomLine(Number(row["room"]))),
    countingSince: () => numberOrNull(database.prepare("select counting_since_ms from team").get()?.["counting_since_ms"]),
  };
}
