import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { Quote, QuotedAuthor, QuoteRules } from "../../core/ports/quotes.ts";

type Row = Record<string, SQLOutputValue>;

export type Quotes = {
  readonly isOfConversation: (message: number, bot: number) => boolean;
  readonly isOfRoom: (message: number, room: number) => boolean;
  readonly quoteOf: (message: number) => Quote | null;
  readonly partFor: (message: number) => string | null;
};

function authorOf(row: Row): QuotedAuthor {
  if (row["author"] === "bot") return { kind: "bot", name: String(row["name"]), isRemoved: row["removed_ms"] !== null };
  return { kind: row["author"] === "user" ? "user" : "app" };
}

const quoteIn = (row: Row): Quote => ({ author: authorOf(row), text: String(row["text"]) });

export function createQuotes(database: DatabaseSync, rules: QuoteRules): Quotes {
  const replyOf = (message: number) => database.prepare("select message.text as reply, quoted.text, quoted.author, bot.name, bot.removed_ms from message join message as quoted on quoted.id = message.quoted left join bot on bot.id = quoted.author_bot where message.id = ?").get(message);

  return {
    isOfConversation: (message, bot) => database.prepare("select 1 from delivery where message = ?1 and bot = ?2 and room is null union all select 1 from delivery where answer = ?1 and bot = ?2 and room is null").get(message, bot) !== undefined,
    isOfRoom: (message, room) => database.prepare("select 1 from message where id = ? and room = ?").get(message, room) !== undefined,
    quoteOf: (message) => {
      const row = replyOf(message);
      return row ? quoteIn(row) : null;
    },
    partFor: (message) => {
      const row = replyOf(message);
      return row ? rules.quotePartOf(quoteIn(row), String(row["reply"])) : null;
    },
  };
}
