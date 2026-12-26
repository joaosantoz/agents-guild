import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { Said, SaidMessage, SaidStore } from "../../core/ports/said.ts";
import { isReadable } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

// Without a damaged row, only the last text of that bot is missing in the list.
const readable = isReadable("said.bot", "said.author_bot", "said.at_ms", "said.answer_ms", "said.seen_ms");

const saveQuery = `
  insert into said (bot, author, author_bot, text, at_ms, answer, answer_ms, answer_conversation) values (?, ?, ?, ?, ?, ?, ?, ?)
  on conflict (bot) do update set author = excluded.author, author_bot = excluded.author_bot, text = excluded.text, at_ms = excluded.at_ms, answer = excluded.answer, answer_ms = excluded.answer_ms, answer_conversation = excluded.answer_conversation`;

function authorOf(row: Row): SaidMessage["author"] {
  if (row["author"] === "bot") return { kind: "bot", bot: Number(row["author_bot"]), name: String(row["name"]) };
  return { kind: row["author"] === "user" ? "user" : "self" };
}

const saidOf = (row: Row): Said => ({
  message: row["author"] === null ? null : { author: authorOf(row), atMilliseconds: Number(row["at_ms"]), text: String(row["text"]) },
  answer: row["answer"] === null ? null : { entry: String(row["answer"]), atMilliseconds: Number(row["answer_ms"]), conversation: String(row["answer_conversation"]) },
  seenAtMilliseconds: Number(row["seen_ms"]),
});

export const forgetSaid = (database: DatabaseSync): void => database.exec("update said set author = null, author_bot = null, text = null, at_ms = null, answer = null, answer_ms = null, answer_conversation = null");

export function createSaidStore(database: DatabaseSync): SaidStore {
  return {
    all: () => new Map(database.prepare(`select said.*, bot.name from said left join bot on bot.id = said.author_bot where ${readable}`).all().map((row) => [Number(row["bot"]), saidOf(row)])),

    save: (bot, { message, answer }) => {
      const author = message?.author;
      database.prepare(saveQuery).run(bot, author?.kind ?? null, author?.kind === "bot" ? author.bot : null, message?.text ?? null, message?.atMilliseconds ?? null, answer?.entry ?? null, answer?.atMilliseconds ?? null, answer?.conversation ?? null);
    },

    see: (bot, answerAtMilliseconds) => void database.prepare("update said set seen_ms = ?1 where bot = ?2 and seen_ms < ?1").run(answerAtMilliseconds, bot),
  };
}
