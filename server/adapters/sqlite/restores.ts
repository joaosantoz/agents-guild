import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { DeliveryState } from "../../core/ports/deliveries.ts";
import type { OldTeam, RestoredMessage, RestoreStore } from "../../core/ports/restores.ts";
import type { RoomQueue } from "./room-queue.ts";
import { shownRoomName } from "./threads.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const longestListed = 300;
const textOrNull = (value: SQLOutputValue | undefined): string | null => (typeof value === "string" ? value : null);

export function saveRestore(database: DatabaseSync, nowMilliseconds: number, oldTeam: string | null, cancelledRuns: number): void {
  const { lastInsertRowid } = database.prepare("insert into restore (restored_ms, old_team, cancelled_runs) values (?, ?, ?)").run(nowMilliseconds, oldTeam, cancelledRuns);
  database
    .prepare("insert into restored_delivery (delivery, restore, outcome) select delivery.id, ?, case when state = 'waiting' and not exists (select 1 from early_try where early_try.delivery = delivery.id and early_try.ended_ms is null) then 'cancelled' else 'in doubt' end from delivery join message on message.id = delivery.message where message.run is null and state in ('waiting', 'sending') and ended_ms is null")
    .run(lastInsertRowid);
}

export const oldTeamsOf = (database: DatabaseSync): readonly OldTeam[] =>
  database.prepare("select old_team, restored_ms from restore where old_team is not null order by id desc").all().map((row) => ({ id: String(row["old_team"]), restoredAtMilliseconds: Number(row["restored_ms"]) }));

const authorOf = (value: SQLOutputValue | undefined): RestoredMessage["author"] => (value === "bot" || value === "app" ? value : "user");

const messageOf = (row: Row): RestoredMessage => ({
  delivery: Number(row["delivery"]),
  outcome: row["outcome"] === "cancelled" ? "cancelled" : "inDoubt",
  author: authorOf(row["author"]),
  authorName: textOrNull(row["author_name"]),
  bot: { id: Number(row["bot"]), name: String(row["bot_name"]), isRemoved: row["is_removed"] === 1, isArchived: row["is_archived"] === 1 },
  room: row["room_name"] === null ? null : { name: String(row["room_name"]), isRemoved: row["is_room_removed"] === 1, hasBot: row["is_member"] === 1 },
  text: String(row["text"]),
  createdAtMilliseconds: Number(row["created_ms"]),
  now: { state: String(row["state"]) as DeliveryState, reason: [textOrNull(row["reason"]), textOrNull(row["reason_detail"])].filter(Boolean).join(": ") || null },
  isSentAgain: row["is_sent_again"] === 1,
  isInLaterCopy: row["is_in_later_copy"] === 1,
});

export function createRestoreStore(database: DatabaseSync, rooms: Pick<RoomQueue, "sendRestored">): RestoreStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);

  return {
    restores: () =>
      all(
        `select restore.id, restore.restored_ms, restore.seen_ms, restore.cancelled_runs, count(*) filter (where outcome = 'cancelled') as cancelled, count(*) filter (where outcome = 'in doubt') as in_doubt
          from restore left join restored_delivery on restored_delivery.restore = restore.id
          where restored_delivery.delivery is not null or restore.cancelled_runs > 0 group by restore.id order by restore.id desc`,
      ).map((row) => ({ id: Number(row["id"]), restoredAtMilliseconds: Number(row["restored_ms"]), cancelled: Number(row["cancelled"]), inDoubt: Number(row["in_doubt"]), cancelledRuns: Number(row["cancelled_runs"]), isSeen: row["seen_ms"] !== null })),

    restoredMessages: (restore, before, most) => {
      if (!one("select 1 from restore where id = ?", restore)) return null;
      return all(
        `select restored_delivery.delivery, restored_delivery.outcome, latest.id <> delivery.id as is_sent_again, delivery.bot,
            latest.id <> delivery.id and exists (select 1 from restored_delivery as other where other.delivery = latest.id) as is_in_later_copy,
            message.author, author.name as author_name, substr(message.text, 1, ${longestListed}) as text, message.created_ms,
            bot.name as bot_name, bot.removed_ms is not null or bot.removing_ms is not null as is_removed, bot.archived_ms is not null as is_archived,
            ${shownRoomName} as room_name, room.removed_ms is not null as is_room_removed, member.bot is not null as is_member,
            latest.state, latest.reason, latest.reason_detail
          from restored_delivery join delivery on delivery.id = restored_delivery.delivery
          join delivery as latest on latest.id = case when delivery.room is null then (select max(id) from delivery as later where later.message = delivery.message and later.bot = delivery.bot) else coalesce(restored_delivery.sent_again, delivery.id) end
          join message on message.id = delivery.message join bot on bot.id = delivery.bot
          left join bot as author on author.id = message.author_bot left join room on room.id = delivery.room
          left join member on member.room = delivery.room and member.bot = delivery.bot
          where restored_delivery.restore = ? and restored_delivery.delivery < ? order by restored_delivery.delivery desc limit ?`,
        restore, before ?? Number.MAX_SAFE_INTEGER, most,
      ).map(messageOf);
    },

    closeNotice: (restore, nowMilliseconds) => run("update restore set seen_ms = coalesce(seen_ms, ?) where id = ?", nowMilliseconds, restore).changes > 0,

    sendRestored: (delivery, nowMilliseconds) =>
      inTransaction(database, () => {
        const saved = one(
          `select restored_delivery.sent_again, delivery.room, bot.archived_ms, bot.removed_ms is not null or bot.removing_ms is not null as is_removed
            from restored_delivery join delivery on delivery.id = restored_delivery.delivery join bot on bot.id = delivery.bot
            where restored_delivery.delivery = ? and restored_delivery.outcome = 'cancelled'`,
          delivery,
        );
        if (!saved) return { kind: "notFound" };
        if (typeof saved["sent_again"] === "number") return { kind: "sent", delivery: saved["sent_again"] };
        if (saved["is_removed"] === 1) return { kind: "botRemoved" };
        if (saved["archived_ms"] !== null) return { kind: "botArchived" };
        const called = saved["room"] === null ? null : rooms.sendRestored(delivery, Number(saved["room"]), nowMilliseconds);
        if (called && called.kind !== "called") return called;
        const added = called?.delivery ?? Number(run("insert into delivery (message, project, bot) select message, project, bot from delivery where id = ?", delivery).lastInsertRowid);
        run("update restored_delivery set sent_again = ? where delivery = ?", added, delivery);
        return { kind: "sent", delivery: added };
      }),
  };
}
