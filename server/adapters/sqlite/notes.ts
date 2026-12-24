import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { Note, NoteCaller, NoteStore } from "../../core/ports/notes.ts";
import { inTransaction } from "./rows.ts";

type Place = { readonly project: number; readonly bot: number | null };

const noteOf = (row: Readonly<Record<string, SQLOutputValue>>): Note => ({
  id: Number(row["id"]),
  text: String(row["text"]),
  author: row["author"] === "bot" ? { kind: "bot", name: String(row["name"]), isRemoved: row["is_bot_removed"] === 1 } : { kind: "user" },
  isDecision: row["is_decision"] === 1,
  createdAtMilliseconds: Number(row["created_ms"]),
});

export function createNoteStore(database: DatabaseSync): NoteStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);
  const countOf = (sql: string, ...values: readonly SQLInputValue[]) => Number(one(`select count(*) as count from note where removed_ms is null and ${sql}`, ...values)?.["count"]);

  function placeOf(caller: NoteCaller): Place | null {
    if (caller.kind === "user") return one("select 1 from project where id = ?", caller.project) ? { project: caller.project, bot: null } : null;
    const row = one("select bot.id, bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null", caller.session);
    return row ? { project: Number(row["project"]), bot: Number(row["id"]) } : null;
  }

  return {
    revision: () => {
      const row = one("select (select max(id) from note) as last, (select count(*) from note where removed_ms is null) as active");
      return `${Number(row?.["last"])}:${Number(row?.["active"])}`;
    },

    decide: (project, id, nowMilliseconds) =>
      inTransaction(database, () => {
        const note = one("select text, same_as, is_decision, removed_ms from note where id = ? and project = ?", id, project);
        if (!note) return { kind: "notFound" };
        const same = String(note["same_as"]);
        const active = one("select id from note where project = ? and same_as = ? and is_decision = 1 and removed_ms is null", project, same);
        if (active) return { kind: "alreadyDecided", note: Number(active["id"]) };
        if (note["removed_ms"] !== null) return { kind: "removed" };
        run("update note set removed_ms = ?, removed_by = 'user' where id = ?", nowMilliseconds, id);
        const { lastInsertRowid } = run("insert into note (project, text, same_as, author, is_decision, created_ms) values (?, ?, ?, 'user', 1, ?)", project, String(note["text"]), same, nowMilliseconds);
        return { kind: "decided", note: Number(lastInsertRowid) };
      }),

    list: (caller, after, most) => {
      const place = placeOf(caller);
      if (!place) return { kind: "notACaller" };
      const last = after === null ? null : one("select is_decision, id from note where id = ? and project = ?", after, place.project);
      if (last === undefined) return { kind: "notFound" };
      const where = "note.project = ? and (note.is_decision, note.id) < (?, ?)";
      const values = [place.project, last ? Number(last["is_decision"]) : 2, last ? Number(last["id"]) : 0];
      const notes = all(
        `select note.*, bot.name, bot.removed_ms is not null as is_bot_removed from note left join bot on bot.id = note.author_bot
          where note.removed_ms is null and ${where} order by note.is_decision desc, note.id desc limit ?`,
        ...values, most,
      ).map(noteOf);
      return { kind: "notes", notes, left: countOf(where, ...values) - notes.length };
    },

    add: (caller, { text, sameAs, isDecision }, mostOfBot, nowMilliseconds) =>
      inTransaction(database, () => {
        const place = placeOf(caller);
        if (!place) return { kind: "notACaller" };
        const { project, bot } = place;
        if (bot !== null && isDecision) return { kind: "onlyUserDecides" };
        const same = one("select id from note where project = ? and same_as = ? and removed_ms is null", project, sameAs);
        if (same) return { kind: "alreadyThere", note: Number(same["id"]) };
        if (bot !== null && one("select 1 from note where project = ? and same_as = ? and removed_by = 'user'", project, sameAs)) return { kind: "removedByUser" };
        const active = bot === null ? 0 : countOf("author_bot = ?", bot);
        if (active >= mostOfBot) return { kind: "tooMany", active };
        const { lastInsertRowid } = run(
          "insert into note (project, text, same_as, author, author_bot, is_decision, created_ms) values (?, ?, ?, ?, ?, ?, ?)",
          project, text, sameAs, bot === null ? "user" : "bot", bot, Number(isDecision), nowMilliseconds,
        );
        return { kind: "added", note: Number(lastInsertRowid) };
      }),

    remove: (caller, id, nowMilliseconds) =>
      inTransaction(database, () => {
        const place = placeOf(caller);
        if (!place) return { kind: "notACaller" };
        const note = one("select author_bot, removed_ms from note where id = ? and project = ?", id, place.project);
        if (!note) return { kind: "notFound" };
        if (note["removed_ms"] !== null) return { kind: "alreadyRemoved" };
        if (place.bot !== null && note["author_bot"] !== place.bot) return { kind: "notYours" };
        run("update note set removed_ms = ?, removed_by = ?, removed_by_bot = ? where id = ?", nowMilliseconds, place.bot === null ? "user" : "bot", place.bot, id);
        return { kind: "removed" };
      }),
  };
}
