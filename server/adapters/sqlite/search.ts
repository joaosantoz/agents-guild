import { rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { type FoundText, type SearchAuthor, SearchError, type SearchPlace, type SearchProblem, type SearchStore } from "../../core/ports/search.ts";
import { entryAt, messageOf, preparePrivateFile } from "./files.ts";
import { inTransaction, numberOf, tablesOf } from "./rows.ts";
import { shownRoom, shownRoomName, threadOf } from "./threads.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;
type Progress = { readonly message: number; readonly change: number };

const format = 1;
const longestWaitMilliseconds = 100;
const endings = ["", "-journal", "-wal", "-shm"];
const indexedFields = new Set(["created", "title", "details", "done_when", "removed"]);

const withoutAccents = "content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'";
const tables = `
  create virtual table message_text using fts5(text, ${withoutAccents});
  create virtual table card_text using fts5(title, details, done_when, ${withoutAccents});
  create virtual table comment_text using fts5(text, ${withoutAccents});
  create table progress (only_row integer primary key check (only_row = 1), team text not null, message integer not null, change integer not null) strict;
  insert into progress select 1, id, 0, 0 from team.team;
  pragma user_version = ${format};`;

const problems: ReadonlyMap<unknown, SearchProblem> = new Map<unknown, SearchProblem>([
  [1, "damaged"], [11, "damaged"], [19, "damaged"], [26, "damaged"],
  [3, "noPermission"], [8, "noPermission"], [14, "noPermission"], ["EACCES", "noPermission"], ["EPERM", "noPermission"],
  [13, "noSpace"], ["ENOSPC", "noSpace"],
]);

function searchErrorOf(error: unknown): SearchError {
  if (error instanceof SearchError) return error;
  const { errcode, code }: Readonly<Record<string, unknown>> = error instanceof Error ? { ...error } : {};
  const known = problems.get(typeof errcode === "number" ? errcode & 0xff : code);
  return new SearchError(known ?? "other", messageOf(error));
}

const authorOf = (row: Row): SearchAuthor =>
  row["author"] === null ? { kind: "user" } : { kind: "bot", bot: Number(row["author"]), name: String(row["author_name"]), isRemoved: row["is_author_removed"] === 1 };

function placeOf(row: Row): SearchPlace {
  if (row["room"] === null) return { kind: "conversation", bot: Number(row["receiver"]), name: String(row["receiver_name"]) };
  return { kind: "room", room: Number(row["room"]), ...threadOf(row), name: String(row["room_name"]) };
}

const cardOf = (row: Row): SearchPlace => ({ kind: "card", number: Number(row["number"]), key: `${String(row["card_prefix"])}-${Number(row["number"])}`, title: String(row["title"]) });

const foundCard = (row: Row): FoundText => ({ kind: "card", id: Number(row["id"]), place: cardOf(row), author: authorOf(row), atMilliseconds: Number(row["created_ms"]), texts: [String(row["title"]), String(row["details"]), String(row["done_when"])] });

const authorColumns = "author.id as author, author.name as author_name, author.removed_ms is not null as is_author_removed";

const receiver = `case when message.room is null then coalesce(
  (select delivery.bot from team.delivery join team.bot on bot.id = delivery.bot where delivery.message = message.id and bot.removed_ms is null order by delivery.id limit 1),
  case when not exists (select 1 from team.delivery where delivery.message = message.id) then message.author_bot end) end`;

const messages = `select message.id, message.text, message.created_ms, ${authorColumns}, ${shownRoom} as room, ${shownRoomName} as room_name, room.first_message as thread, receiver.id as receiver, receiver.name as receiver_name
  from message_text join team.message on message.id = message_text.rowid
  left join team.room on room.id = message.room
  left join team.bot as author on author.id = message.author_bot
  left join team.bot as receiver on receiver.id = ${receiver}
  where message_text match ? and message.project = ?
    and case when message.room is null then receiver.id is not null and author.removed_ms is null else room.removed_ms is null end
  order by message_text.rowid desc limit ?`;

const cardColumns = `card.id, card.number, card.title, card.details, card.done_when, project.card_prefix, ${authorColumns},
    (select created_ms from card_change where card_change.card = card.id order by card_change.id limit 1) as created_ms`;

const cardByNumber = `select ${cardColumns} from card join project on project.id = card.project left join bot as author on author.id = card.created_by
  where card.project = ? and card.number = ? and card.removed_ms is null`;

const cards = `select ${cardColumns}
  from card_text join team.card on card.id = card_text.rowid join team.project on project.id = card.project
  left join team.bot as author on author.id = card.created_by
  where card_text match ? and card.project = ? and card.removed_ms is null
  order by card_text.rowid desc limit ?`;

const comments = `select card_change.id, card_change.value, card_change.created_ms, card.number, card.title, project.card_prefix, ${authorColumns}
  from comment_text join team.card_change on card_change.id = comment_text.rowid join team.card on card.id = card_change.card join team.project on project.id = card.project
  left join team.bot as author on author.id = card_change.author_bot
  where comment_text match ? and card.project = ? and card.removed_ms is null
  order by comment_text.rowid desc limit ?`;

const savedMessage = `select message.text from message join bot on bot.id = ?2 and bot.project = message.project and bot.removed_ms is null
  where message.project = ?1 and message.id = ?3 and message.room is null
    and (message.author_bot = ?2 or exists (select 1 from delivery where delivery.message = ?3 and delivery.bot = ?2))`;

const targetOfMessage = `select id, message from delivery where bot = ?1 and (message = ?2 or answer = ?2) order by id desc limit 1`;

const matchOf = (words: readonly string[]): string => `${words.map((word) => `"${word.replaceAll('"', '""')}"`).join(" ")}*`;

function addMessages(database: DatabaseSync, from: number, last: number, isLate: () => boolean): number {
  const add = database.prepare("insert into message_text (rowid, text) values (?, ?)");
  for (const { id, text } of database.prepare("select id, text from team.message where id > ? and author <> 'app' order by id").iterate(from)) {
    add.run(Number(id), String(text));
    if (isLate()) return Number(id);
  }
  return last;
}

function addChanges(database: DatabaseSync, from: number, last: number, isLate: () => boolean): number {
  const comment = database.prepare("insert into comment_text (rowid, text) values (?, ?)");
  const forget = database.prepare("delete from card_text where rowid = ?");
  const add = database.prepare("insert into card_text (rowid, title, details, done_when) select id, title, details, done_when from team.card where id = ? and removed_ms is null");
  for (const { id, card, field, value } of database.prepare("select id, card, field, value from team.card_change where id > ? order by id").iterate(from)) {
    if (field === "comment") comment.run(Number(id), String(value));
    if (indexedFields.has(String(field))) {
      forget.run(Number(card));
      add.run(Number(card));
    }
    if (isLate()) return Number(id);
  }
  return last;
}

export function createSearchStore(team: DatabaseSync, folder: string): SearchStore & { readonly close: () => void } {
  const path = join(folder, "search.db");
  let opened: DatabaseSync | null = null;

  function close(): void {
    opened?.close();
    opened = null;
  }

  function open(): DatabaseSync {
    if (endings.some((ending) => entryAt(`${path}${ending}`)?.isFile() === false)) throw new SearchError("notAFile", `${path} or a file beside it is a link or a folder`);
    preparePrivateFile(path);
    const database = new DatabaseSync(path, { timeout: longestWaitMilliseconds });
    opened = database;
    database.exec("pragma journal_mode = wal; pragma synchronous = normal");
    database.prepare("attach ? as team").run(`${pathToFileURL(join(folder, "team.db")).href}?mode=ro`);
    if (!tablesOf(database).length) inTransaction(database, () => database.exec(tables));
    if (numberOf(database, "pragma main.user_version") !== format) throw new SearchError("damaged", `${path} has another format`);
    return database;
  }

  function using<Result>(work: (database: DatabaseSync) => Result): Result {
    try {
      return work(opened ?? open());
    } catch (error) {
      close();
      throw searchErrorOf(error);
    }
  }

  function progressIn(database: DatabaseSync): Progress & { readonly last: Progress } {
    const row = database
      .prepare("select progress.*, team.id as team_now, (select coalesce(max(id), 0) from team.message) as last_message, (select coalesce(max(id), 0) from team.card_change) as last_change from progress, team.team")
      .get();
    if (!row) throw new SearchError("damaged", `${path} has no progress`);
    const progress = { message: Number(row["message"]), change: Number(row["change"]) };
    const last = { message: Number(row["last_message"]), change: Number(row["last_change"]) };
    const isOfThisTeam = row["team"] === row["team_now"] && progress.message <= last.message && progress.change <= last.change;
    if (!isOfThisTeam) throw new SearchError("otherTeam", `${path} was made from another database`);
    return { ...progress, last };
  }

  return {
    hasProject: (project) => team.prepare("select 1 from project where id = ?").get(project) !== undefined,

    names: (project) =>
      team
        .prepare("select 'bot' as kind, id, name, created_ms from bot where project = ?1 and removed_ms is null union all select 'room', id, name, created_ms from room where project = ?1 and removed_ms is null and parent is null order by kind, name")
        .all(project)
        .map((row) => ({ kind: row["kind"] === "bot" ? "bot" : "room", id: Number(row["id"]), name: String(row["name"]), atMilliseconds: Number(row["created_ms"]) })),

    message: (project, bot, message) => {
      const saved = team.prepare(savedMessage).get(project, bot, message);
      if (!saved) return null;
      const target = team.prepare(targetOfMessage).get(bot, message);
      return { text: String(saved["text"]), target: target ? { delivery: Number(target["id"]), what: target["message"] === message ? "message" : "answer" } : null };
    },

    update: (milliseconds) =>
      using((database) => {
        const end = performance.now() + milliseconds;
        const isLate = () => performance.now() >= end;
        return inTransaction(database, () => {
          const { message, change, last } = progressIn(database);
          if (message === last.message && change === last.change) return true;
          const nextMessage = addMessages(database, message, last.message, isLate);
          const nextChange = nextMessage === last.message ? addChanges(database, change, last.change, isLate) : change;
          database.prepare("update progress set message = ?, change = ?").run(nextMessage, nextChange);
          return nextMessage === last.message && nextChange === last.change;
        });
      }),

    find: (project, words, most, only) =>
      using((database) => {
        const match = matchOf(words);
        const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
        const ofCards = () => [
          ...all(cards, match, project, most).map(foundCard),
          ...all(comments, match, project, most).map((row): FoundText => ({ kind: "comment", id: Number(row["id"]), place: cardOf(row), author: authorOf(row), atMilliseconds: Number(row["created_ms"]), texts: [String(row["value"])] })),
        ];
        const ofMessages = () => all(messages, match, project, most).map((row): FoundText => ({ kind: "message", id: Number(row["id"]), place: placeOf(row), author: authorOf(row), atMilliseconds: Number(row["created_ms"]), texts: [String(row["text"])] }));
        return [...(only === "messages" ? [] : ofCards()), ...(only === "cards" ? [] : ofMessages())];
      }),

    card: (searched, prefix, number) => {
      const isWanted = (row: Row) => (prefix === null ? Number(row["id"]) === searched : String(row["card_prefix"]).toLowerCase() === prefix.toLowerCase());
      const project = team.prepare("select id, name, card_prefix from project").all().find(isWanted);
      const row = project && team.prepare(cardByNumber).get(Number(project["id"]), number);
      return project && row ? { ...foundCard(row), project: { id: Number(project["id"]), name: String(project["name"]) } } : null;
    },

    remake: () => {
      close();
      try {
        endings.forEach((ending) => rmSync(`${path}${ending}`, { force: true }));
      } catch (error) {
        throw searchErrorOf(error);
      }
    },

    close,
  };
}
