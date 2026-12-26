import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { Quote, QuotedAuthor, QuoteRules, ShownQuote } from "../../core/ports/quotes.ts";

type Row = Record<string, SQLOutputValue>;

export type Quotes = {
  readonly isOfConversation: (message: number, bot: number) => boolean;
  readonly isOfRoom: (message: number, room: number) => boolean;
  readonly quoteOf: (message: number) => Quote | null;
  readonly partFor: (message: number, images: string) => string | null;
};

function authorOf(row: Row): QuotedAuthor {
  if (row["author"] === "bot") return { kind: "bot", name: String(row["name"]), isRemoved: row["removed_ms"] !== null };
  return { kind: row["author"] === "user" ? "user" : "app" };
}

const imagesOf = ({ images, files }: Row) => ({ ...(Number(images) > 0 && { images: Number(images) }), ...(Number(files) > 0 && { files: Number(files) }) });

const quoteIn = (row: Row): Quote => ({ author: authorOf(row), text: String(row["text"]), ...imagesOf(row) });

const countOfQuoted = (condition: string) => `(select count(*) from message_image join image on image.id = message_image.image where message_image.message = quoted.id and ${condition})`;
const imagesOfQuoted = `${countOfQuoted("image.name is null")} as images, ${countOfQuoted("image.name is not null")} as files`;

const longestShown = 200;

export function shownQuotes(database: DatabaseSync, messages: readonly number[]): ReadonlyMap<number, ShownQuote> {
  if (!messages.length) return new Map();
  const rows = database.prepare(`select message.id, message.quoted, quoted.author, bot.name, case when length(quoted.text) > ?2 then substr(quoted.text, 1, ?2) || '…' else quoted.text end as start, ${imagesOfQuoted} from message join message as quoted on quoted.id = message.quoted left join bot on bot.id = quoted.author_bot where message.id in (select value from json_each(?1))`).all(JSON.stringify(messages), longestShown);
  return new Map(rows.map((row) => {
    const author = row["author"] === "bot" ? ({ kind: "bot", name: String(row["name"]) } as const) : ({ kind: row["author"] === "user" ? "user" : "app", name: null } as const);
    return [Number(row["id"]), { message: Number(row["quoted"]), author, start: String(row["start"]), ...imagesOf(row) }];
  }));
}

export function createQuotes(database: DatabaseSync, rules: QuoteRules): Quotes {
  const replyOf = (message: number) => database.prepare(`select message.text as reply, quoted.text, quoted.author, bot.name, bot.removed_ms, ${imagesOfQuoted} from message join message as quoted on quoted.id = message.quoted left join bot on bot.id = quoted.author_bot where message.id = ?`).get(message);

  return {
    isOfConversation: (message, bot) => database.prepare("select 1 from delivery where message = ?1 and bot = ?2 and room is null union all select 1 from delivery where answer = ?1 and bot = ?2 and room is null union all select 1 from later_answer join delivery on delivery.id = later_answer.delivery where later_answer.message = ?1 and delivery.bot = ?2 and delivery.room is null").get(message, bot) !== undefined,
    isOfRoom: (message, room) => database.prepare("select 1 from message where id = ?1 and room = ?2").get(message, room) !== undefined,
    quoteOf: (message) => {
      const row = replyOf(message);
      return row ? quoteIn(row) : null;
    },
    partFor: (message, images) => {
      const row = replyOf(message);
      return row ? rules.quotePartOf(quoteIn(row), String(row["reply"]), images) : null;
    },
  };
}
