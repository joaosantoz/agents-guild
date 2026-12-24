import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { InboxStore, UserCall } from "../../core/ports/inbox.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

function placeOf(row: Row): UserCall["place"] {
  if (row["card"] !== null) return { kind: "card", number: Number(row["card"]) };
  const delivery = Number(row["delivery"]);
  return row["room"] === null ? { kind: "chat", delivery } : { kind: "room", room: Number(row["room"]), delivery };
}

const hasFailed = (row: Row): boolean => row["state"] === "failed" || row["state"] === "interrupted";

export function createInboxStore(database: DatabaseSync): InboxStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);

  return {
    calls: () =>
      database
        .prepare("select user_call.*, delivery.room, card.number as card from user_call left join delivery on delivery.id = user_call.delivery left join card_change on card_change.id = user_call.card_change left join card on card.id = card_change.card where user_call.done_ms is null order by user_call.id")
        .all()
        .map((row) => ({ id: Number(row["id"]), project: Number(row["project"]), bot: Number(row["bot"]), place: placeOf(row), paragraph: String(row["paragraph"]), createdAtMilliseconds: Number(row["created_ms"]) })),

    closeCall: (call, nowMilliseconds) => {
      const row = one("select user_call.bot, user_call.delivery, delivery.room, card_change.card from user_call left join delivery on delivery.id = user_call.delivery left join card_change on card_change.id = user_call.card_change where user_call.id = ?", call);
      if (!row) return "notFound";
      run(
        `update user_call set done_ms = ? where done_ms is null and bot = ? and id <= ? and case when delivery is null
          then (select card from card_change where id = user_call.card_change) is ?
          else ? is null and (select room from delivery where id = user_call.delivery) is ? end`,
        nowMilliseconds, Number(row["bot"]), call, row["card"] ?? null, row["card"] ?? null, row["room"] ?? null,
      );
      return "closed";
    },

    closeDelivery: (delivery, nowMilliseconds) => {
      const row = one("select state from delivery where id = ?", delivery);
      if (!row) return "notFound";
      if (!hasFailed(row)) return "notEnded";
      run("update delivery set inbox_done_ms = coalesce(inbox_done_ms, ?) where id = ?", nowMilliseconds, delivery);
      return "closed";
    },

    repeat: (delivery, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select delivery.*, bot.removed_ms, bot.removing_ms from delivery join bot on bot.id = delivery.bot where delivery.id = ?", delivery);
        if (!row) return { kind: "notFound" };
        if (row["room"] !== null) return { kind: "inRoom" };
        if (!hasFailed(row)) return { kind: "notEnded" };
        if (row["repeated_as"] !== null) return { kind: "sent", message: Number(row["repeated_as"]) };
        if (row["removed_ms"] !== null || row["removing_ms"] !== null) return { kind: "botRemoved" };
        const message = Number(run("insert into message (project, author, author_bot, text, created_ms) select project, author, author_bot, text, ? from message where id = ?", nowMilliseconds, Number(row["message"])).lastInsertRowid);
        run("insert into delivery (message, project, bot) values (?, ?, ?)", message, Number(row["project"]), Number(row["bot"]));
        run("update delivery set repeated_as = ?, inbox_done_ms = coalesce(inbox_done_ms, ?) where id = ?", message, nowMilliseconds, delivery);
        return { kind: "sent", message };
      }),
  };
}
