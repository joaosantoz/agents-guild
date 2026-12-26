import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { Note, NoteAuthor, NoteCaller, NoteChange, NoteStore } from "../../core/ports/notes.ts";
import { inTransaction } from "./rows.ts";
import { organizeTheTeam } from "./team-changes.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;
type Place = { readonly project: number; readonly bot: number | null; readonly mayOrganize: boolean };

const authorOf = (name: SQLOutputValue | undefined, isRemoved: SQLOutputValue | undefined): NoteAuthor => (typeof name === "string" ? { kind: "bot", name, isRemoved: isRemoved === 1 } : { kind: "user" });

const noteOf = (row: Row): Note => ({
  id: Number(row["id"]),
  text: String(row["text"]),
  author: authorOf(row["name"], row["is_bot_removed"]),
  ...(row["editor"] !== null && { editedBy: authorOf(row["editor"], row["is_editor_removed"]) }),
  isDecision: row["is_decision"] === 1,
  createdAtMilliseconds: Number(row["created_ms"]),
});

const notesWithNames = `select note.*, bot.name, bot.removed_ms is not null as is_bot_removed, editor.name as editor, editor.removed_ms is not null as is_editor_removed from note
  left join bot on bot.id = note.author_bot
  left join note_change as edit on edit.id = (select max(id) from note_change where note_change.note = note.id and kind = 'edited') and edit.author_bot is not note.author_bot
  left join bot as editor on editor.id = edit.author_bot`;

const changeOf = (row: Row): NoteChange => ({
  id: Number(row["id"]),
  note: Number(row["note"]),
  kind: String(row["kind"]) as NoteChange["kind"],
  by: authorOf(row["name"], row["is_bot_removed"]),
  before: String(row["before"]),
  after: row["after"] === null ? null : String(row["after"]),
  atMilliseconds: Number(row["created_ms"]),
  ...(row["decided_as"] !== null && { decidedAs: Number(row["decided_as"]) }),
});

// `decide` removes the note and writes the decision at the same time, with the same text.
const decidedAs = `(select min(decision.id) from note as decision where note_change.kind = 'removed' and note_change.author = 'user' and decision.project = note_change.project and decision.is_decision = 1
  and decision.id > note_change.note and decision.created_ms = note_change.created_ms and decision.text = note_change.before) as decided_as`;

// The user changes any note, and a decision is only of the user.
function problemWith(note: Row, { bot, mayOrganize }: Place): "decision" | "notYours" | null {
  if (bot === null) return null;
  if (note["is_decision"] === 1) return "decision";
  return mayOrganize || note["author_bot"] === bot ? null : "notYours";
}

export function createNoteStore(database: DatabaseSync): NoteStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);
  const countOf = (sql: string, ...values: readonly SQLInputValue[]) => Number(one(`select count(*) as count from note where removed_ms is null and ${sql}`, ...values)?.["count"]);

  function placeOf(caller: NoteCaller): Place | null {
    if (caller.kind === "user") return one("select 1 from project where id = ?", caller.project) ? { project: caller.project, bot: null, mayOrganize: false } : null;
    const row = one("select bot.id, bot.project, exists (select 1 from permission where permission.bot = bot.id and permission.name = ?) as may_organize from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null", organizeTheTeam, caller.session);
    return row ? { project: Number(row["project"]), bot: Number(row["id"]), mayOrganize: row["may_organize"] === 1 } : null;
  }

  const activeWith = (project: number, sameAs: string) => {
    const row = one("select id from note where project = ? and same_as = ? and removed_ms is null", project, sameAs);
    return row ? Number(row["id"]) : null;
  };
  // Several notes can have had the text. When the user brings one of them back, the older removals of the others don't count.
  const isRemovedByUser = (project: number, sameAs: string) =>
    one(
      `select 1 from note where project = ?1 and same_as = ?2 and removed_by = 'user' and coalesce((select max(id) from note_change where note_change.note = note.id and kind = 'removed'), 1) >
        coalesce((select max(note_change.id) from note as other join note_change on note_change.note = other.id where other.project = ?1 and other.same_as = ?2 and note_change.kind = 'restored' and note_change.author = 'user'), 0)`,
      project, sameAs,
    ) !== undefined;

  function record(change: Pick<NoteChange, "note" | "kind" | "before" | "after">, { project, bot }: Pick<Place, "project" | "bot">, nowMilliseconds: number): void {
    run("insert into note_change (note, project, kind, author, author_bot, before, after, created_ms) values (?, ?, ?, ?, ?, ?, ?, ?)", change.note, project, change.kind, bot === null ? "user" : "bot", bot, change.before, change.after, nowMilliseconds);
  }

  return {
    revision: () => {
      const row = one("select (select max(id) from note) as last, (select count(*) from note where removed_ms is null) as active, (select max(id) from note_change) as change");
      return `${Number(row?.["last"])}:${Number(row?.["active"])}:${Number(row?.["change"])}`;
    },

    decide: (project, id, seen, nowMilliseconds) =>
      inTransaction(database, () => {
        const note = one("select text, same_as, is_decision, removed_ms from note where id = ? and project = ?", id, project);
        if (!note) return { kind: "notFound" };
        if (seen !== null && note["text"] !== seen) return { kind: "textChanged" };
        const same = String(note["same_as"]);
        const active = one("select id from note where project = ? and same_as = ? and is_decision = 1 and removed_ms is null", project, same);
        if (active) return { kind: "alreadyDecided", note: Number(active["id"]) };
        if (note["removed_ms"] !== null) return { kind: "removed" };
        run("update note set removed_ms = ?, removed_by = 'user' where id = ?", nowMilliseconds, id);
        record({ note: id, kind: "removed", before: String(note["text"]), after: null }, { project, bot: null }, nowMilliseconds);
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
        `${notesWithNames} where note.removed_ms is null and ${where} order by note.is_decision desc, note.id desc limit ?`,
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
        const same = activeWith(project, sameAs);
        if (same !== null) return { kind: "alreadyThere", note: same };
        if (bot !== null && isRemovedByUser(project, sameAs)) return { kind: "removedByUser" };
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
        const note = one("select author_bot, text, is_decision, removed_ms, removed_by from note where id = ? and project = ?", id, place.project);
        if (!note) return { kind: "notFound" };
        // A removal of the user takes the place of one of a bot, so no bot brings the note back.
        if (note["removed_ms"] !== null && (place.bot !== null || note["removed_by"] === "user")) return { kind: "alreadyRemoved" };
        const problem = problemWith(note, place);
        if (problem) return { kind: problem };
        run("update note set removed_ms = ?, removed_by = ?, removed_by_bot = ? where id = ?", nowMilliseconds, place.bot === null ? "user" : "bot", place.bot, id);
        record({ note: id, kind: "removed", before: String(note["text"]), after: null }, place, nowMilliseconds);
        return { kind: "removed" };
      }),

    edit: (caller, id, { text, sameAs }, nowMilliseconds) =>
      inTransaction(database, () => {
        const place = placeOf(caller);
        if (!place) return { kind: "notACaller" };
        const note = one("select author_bot, text, is_decision, removed_ms from note where id = ? and project = ?", id, place.project);
        if (!note) return { kind: "notFound" };
        const problem = problemWith(note, place);
        if (problem) return { kind: problem };
        if (note["removed_ms"] !== null) return { kind: "removed" };
        if (note["text"] === text) return { kind: "same" };
        const same = activeWith(place.project, sameAs);
        if (same !== null && same !== id) return { kind: "alreadyThere", note: same };
        if (isRemovedByUser(place.project, sameAs)) return { kind: "removedByUser" };
        run("update note set text = ?, same_as = ? where id = ?", text, sameAs, id);
        record({ note: id, kind: "edited", before: String(note["text"]), after: text }, place, nowMilliseconds);
        return { kind: "edited" };
      }),

    restore: (caller, id, mostOfBot, nowMilliseconds) =>
      inTransaction(database, () => {
        const place = placeOf(caller);
        if (!place) return { kind: "notACaller" };
        const note = one("select author_bot, text, same_as, is_decision, removed_ms, removed_by, removed_by_bot from note where id = ? and project = ?", id, place.project);
        if (!note) return { kind: "notFound" };
        const problem = problemWith(note, place);
        if (problem) return { kind: problem };
        if (note["removed_ms"] === null) return { kind: "notRemoved" };
        const sameAs = String(note["same_as"]);
        const isOfUser = place.bot === null;
        if (!isOfUser && (note["removed_by"] === "user" || isRemovedByUser(place.project, sameAs))) return { kind: "removedByUser" };
        if (!isOfUser && !place.mayOrganize && note["removed_by_bot"] !== place.bot) return { kind: "notYours" };
        const same = activeWith(place.project, sameAs);
        if (same !== null) return { kind: "alreadyThere", note: same };
        const active = isOfUser || note["author_bot"] === null ? 0 : countOf("author_bot = ?", Number(note["author_bot"]));
        if (active >= mostOfBot) return { kind: "tooMany", active };
        run("update note set removed_ms = null, removed_by = null, removed_by_bot = null where id = ?", id);
        record({ note: id, kind: "restored", before: String(note["text"]), after: null }, place, nowMilliseconds);
        return { kind: "restored" };
      }),

    removedByBots: (caller, most) => {
      const place = placeOf(caller);
      if (!place) return null;
      return all(
        `select noted.*, remover.name as remover, remover.removed_ms is not null as is_remover_removed from (${notesWithNames} where note.project = ? and note.removed_by = 'bot') as noted
          join bot as remover on remover.id = noted.removed_by_bot order by noted.removed_ms desc, noted.id desc limit ?`,
        place.project, most,
      ).map((row) => ({ ...noteOf(row), removedBy: authorOf(row["remover"], row["is_remover_removed"]), removedAtMilliseconds: Number(row["removed_ms"]) }));
    },

    changes: (project, before, most) => {
      if (!one("select 1 from project where id = ?", project)) return { kind: "notFound" };
      const [where, values] = ["note_change.project = ? and note_change.id < ?", [project, before ?? Number.MAX_SAFE_INTEGER]] as const;
      const changes = all(`select note_change.*, bot.name, bot.removed_ms is not null as is_bot_removed, ${decidedAs} from note_change left join bot on bot.id = note_change.author_bot where ${where} order by note_change.id desc limit ?`, ...values, most).map(changeOf);
      return { kind: "changes", changes, left: Number(one(`select count(*) as count from note_change where ${where}`, ...values)?.["count"]) - changes.length };
    },
  };
}
