import type { DatabaseSync } from "node:sqlite";
import { normalName } from "../../core/ports/names.ts";
import type { BotMessage, Store } from "../../core/ports/store.ts";
import { inTransaction } from "./rows.ts";

type Author = { readonly bot: number; readonly project: number };

export function createMessages(database: DatabaseSync): Pick<Store, "openSessions" | "saveMessage" | "messagesOf" | "cancelMessage"> {
  function authorOf(session: number): Author | null {
    const row = database.prepare("select bot.id, bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null").get(session);
    return row ? { bot: Number(row["id"]), project: Number(row["project"]) } : null;
  }

  const deliveriesOf = (message: number): BotMessage["deliveries"] =>
    database
      .prepare("select bot.name, delivery.state, delivery.reason from delivery join bot on bot.id = delivery.bot where delivery.message = ? order by delivery.id")
      .all(message)
      .map((row) => ({ bot: String(row["name"]), state: String(row["state"]), reason: row["reason"] === null ? null : String(row["reason"]) }));

  return {
    openSessions: () =>
      database.prepare("select id, address, terminal_created_ms from session where ended_ms is null and address is not null order by id").all().map((row) => ({
        id: Number(row["id"]),
        address: String(row["address"]),
        terminalCreatedAtMilliseconds: Number(row["terminal_created_ms"]),
      })),

    saveMessage: ({ session, to, text }, nowMilliseconds) =>
      inTransaction(database, () => {
        const author = authorOf(session);
        if (!author) return { kind: "sessionEnded" };
        const names = [...new Set(to.map(normalName))];
        const find = database.prepare("select id from bot where project = ? and name = ? and removed_ms is null");
        const receivers = names.map((name) => ({ name, id: find.get(author.project, name)?.["id"] }));
        const missing = receivers.find(({ id }) => id === undefined);
        if (missing) return { kind: "botNotFound", name: missing.name };
        if (receivers.some(({ id }) => id === author.bot)) return { kind: "itself" };
        const message = Number(database.prepare("insert into message (project, author, author_bot, text, created_ms) values (?, 'bot', ?, ?, ?)").run(author.project, author.bot, text, nowMilliseconds).lastInsertRowid);
        const deliver = database.prepare("insert into delivery (message, project, bot) values (?, ?, ?)");
        receivers.forEach(({ id }) => deliver.run(message, author.project, Number(id)));
        return { kind: "saved", message, deliveries: deliveriesOf(message) };
      }),

    messagesOf: (session, limit) => {
      const author = authorOf(session);
      if (!author) return [];
      return database.prepare("select id, text, created_ms from message where author_bot = ? order by id desc limit ?").all(author.bot, limit).map((row) => ({
        id: Number(row["id"]),
        text: String(row["text"]),
        createdAtMilliseconds: Number(row["created_ms"]),
        deliveries: deliveriesOf(Number(row["id"])),
      }));
    },

    cancelMessage: (session, message, nowMilliseconds) =>
      inTransaction(database, () => {
        const author = authorOf(session);
        const isTheirs = author && database.prepare("select 1 from message where id = ? and author_bot = ?").get(message, author.bot);
        if (!isTheirs) return { kind: "notFound" };
        const waiting = database.prepare("select bot.name from delivery join bot on bot.id = delivery.bot where delivery.message = ? and delivery.state = 'waiting' order by delivery.id").all(message);
        database.prepare("update delivery set state = 'cancelled', reason = 'cancelled by its author', ended_ms = ? where message = ? and state = 'waiting'").run(nowMilliseconds, message);
        return { kind: "cancelled", bots: waiting.map(({ name }) => String(name)) };
      }),
  };
}
