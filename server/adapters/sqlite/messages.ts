import type { DatabaseSync } from "node:sqlite";
import { normalName } from "../../core/ports/names.ts";
import type { TeamRules } from "../../core/ports/rooms.ts";
import type { BotMessage, Store } from "../../core/ports/store.ts";
import type { Deliveries } from "./deliveries.ts";
import { inTransaction } from "./rows.ts";

type Author = { readonly bot: number; readonly project: number };

export function createMessages(database: DatabaseSync, { changeAll, rooms }: Deliveries, rules: TeamRules): Pick<Store, "saveMessage" | "messagesOf" | "cancelMessage"> {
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
    saveMessage: ({ session, to, text }, nowMilliseconds) =>
      inTransaction(database, () => {
        const author = authorOf(session);
        if (!author) return { kind: "sessionEnded" };
        const names = [...new Set(to.map(normalName))];
        const find = database.prepare("select id, archived_ms from bot where project = ? and name = ? and removed_ms is null");
        const receivers = names.map((name) => {
          const row = find.get(author.project, name);
          return { name, id: row?.["id"], isArchived: typeof row?.["archived_ms"] === "number" };
        });
        const missing = receivers.find(({ id }) => id === undefined);
        if (missing) return { kind: "botNotFound", name: missing.name };
        const archived = receivers.find(({ isArchived }) => isArchived);
        if (archived) return { kind: "botArchived", name: archived.name };
        if (receivers.some(({ id }) => id === author.bot)) return { kind: "itself" };
        const message = Number(database.prepare("insert into message (project, author, author_bot, text, created_ms, depth) values (?, 'bot', ?, ?, ?, ?)").run(author.project, author.bot, text, nowMilliseconds, rules.rooms.depthInTurn(rooms.turnOf(session))).lastInsertRowid);
        const deliver = database.prepare("insert into delivery (message, project, bot) values (?, ?, ?)");
        receivers.forEach(({ id }) => deliver.run(message, author.project, Number(id)));
        return { kind: "saved", message, deliveries: deliveriesOf(message) };
      }),

    messagesOf: (session, limit) => {
      const author = authorOf(session);
      if (!author) return [];
      return database.prepare("select id, text, created_ms from message where author_bot = ? and room is null and exists (select 1 from delivery where delivery.message = message.id) order by id desc limit ?").all(author.bot, limit).map((row) => ({
        id: Number(row["id"]),
        text: String(row["text"]),
        createdAtMilliseconds: Number(row["created_ms"]),
        deliveries: deliveriesOf(Number(row["id"])),
      }));
    },

    cancelMessage: (session, message, nowMilliseconds) =>
      inTransaction(database, () => {
        const author = authorOf(session);
        const isTheirs = author && database.prepare("select 1 from message where id = ? and author_bot = ? and room is null and exists (select 1 from delivery where delivery.message = message.id)").get(message, author.bot);
        if (!isTheirs) return { kind: "notFound" };
        const waiting = database.prepare("select bot.name from delivery join bot on bot.id = delivery.bot where delivery.message = ? and delivery.state = 'waiting' order by delivery.id").all(message);
        changeAll("delivery.message = ?", message, rules.cancelledByAuthor, nowMilliseconds);
        return { kind: "cancelled", bots: waiting.map(({ name }) => String(name)) };
      }),
  };
}
