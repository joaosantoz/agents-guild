import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { parseAddress } from "../../core/ports/address.ts";
import type { EarlyOutcome, EarlyTry } from "../../core/ports/early-tries.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

export type EarlyTries = {
  readonly of: (delivery: number) => EarlyTry | null;
  readonly openOf: (bot: number) => { readonly delivery: number; readonly joined: number } | null;
  // The message that entered the turn of this delivery.
  readonly enteredWith: (joined: number) => { readonly delivery: number; readonly isInConversation: boolean } | null;
  // One that nobody knows closes the way in this session. A bot that is turned on again has another one.
  readonly isClosed: (session: number) => boolean;
  // Only Claude Code reads a message during a turn, and only the text of the user goes.
  readonly canEnter: (delivery: number, longest?: number) => boolean;
  readonly open: (delivery: number, bot: number, early: Pick<EarlyTry, "mark" | "session" | "joined" | "sendingAtMilliseconds">) => void;
  readonly saveEntered: (early: EarlyTry) => void;
  readonly end: (mark: string, outcome: EarlyOutcome, nowMilliseconds: number) => void;
};

const sameConversation = "(session.conversation is null or early_try.conversation is null or session.conversation = early_try.conversation)";

function terminalOf(row: Row): EarlyTry["terminal"] {
  const address = parseAddress(String(row["address"] ?? ""));
  return address && { address, createdAtMilliseconds: Number(row["terminal_created_ms"]) };
}

const tryOf = (row: Row): EarlyTry => ({
  mark: String(row["mark"]),
  session: Number(row["session"]),
  joined: Number(row["joined"]),
  sendingAtMilliseconds: Number(row["sending_ms"]),
  enteredAtMilliseconds: row["entered_ms"] === null ? null : Number(row["entered_ms"]),
  isInConversation: row["is_same"] === 1,
  conversations: [...new Set([row["conversation"], row["present_conversation"]].flatMap((conversation) => (conversation === null || conversation === undefined ? [] : [String(conversation)])))],
  terminal: terminalOf(row),
  isSessionOver: row["session_ended_ms"] !== null,
});

export function createEarlyTries(database: DatabaseSync): EarlyTries {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);

  return {
    of: (delivery) => {
      const row = one(`select early_try.*, ${sameConversation} as is_same, session.conversation as present_conversation, session.address, session.terminal_created_ms, session.ended_ms as session_ended_ms from early_try join session on session.id = early_try.session where early_try.delivery = ? and early_try.ended_ms is null`, delivery);
      return row ? tryOf(row) : null;
    },

    openOf: (bot) => {
      const row = one("select delivery, joined from early_try where bot = ? and ended_ms is null", bot);
      return row ? { delivery: Number(row["delivery"]), joined: Number(row["joined"]) } : null;
    },

    enteredWith: (joined) => {
      const row = one(
        `select early_try.delivery, ${sameConversation} as is_same
          from delivery as joined join early_try on early_try.bot = joined.bot and early_try.ended_ms is null and early_try.joined = joined.id left join session on session.id = joined.session
          where joined.id = ? and early_try.entered_ms is not null`,
        joined,
      );
      return row ? { delivery: Number(row["delivery"]), isInConversation: row["is_same"] === 1 } : null;
    },

    isClosed: (session) => one("select 1 from early_try where session = ? and outcome = 'not known'", session) !== undefined,

    canEnter: (delivery, longest = Infinity) => one("select 1 from delivery join message on message.id = delivery.message join bot on bot.id = delivery.bot where delivery.id = ? and bot.agent = 'claude' and message.run is null and length(message.text) <= ? and not exists (select 1 from message_image where message_image.message = message.id)", delivery, Math.min(longest, Number.MAX_SAFE_INTEGER)) !== undefined,

    open: (delivery, bot, { mark, session, joined, sendingAtMilliseconds }) => {
      write("insert into mark (text, delivery, kind, sending_ms) values (?, ?, 'message', ?)", mark, delivery, sendingAtMilliseconds);
      write("insert into early_try (mark, delivery, bot, session, conversation, joined, sending_ms) values (?1, ?2, ?3, ?4, (select conversation from session where id = ?4), ?5, ?6)", mark, delivery, bot, session, joined, sendingAtMilliseconds);
    },

    saveEntered: ({ mark, enteredAtMilliseconds }) => {
      write("update early_try set entered_ms = ? where mark = ?", enteredAtMilliseconds, mark);
      write("update mark set arrived_ms = ? where text = ?", enteredAtMilliseconds, mark);
    },

    end: (mark, outcome, nowMilliseconds) => write("update early_try set outcome = ?, ended_ms = ? where mark = ? and ended_ms is null", outcome, nowMilliseconds, mark),
  };
}

// The copy is older than the team, so the message may be in the conversation. A session has one open delivery at most, so beside another one it can't stay in doubt.
export function doubtRestoredTries(database: DatabaseSync, nowMilliseconds: number): void {
  const tried = "select mark, session, sending_ms from early_try where early_try.delivery = delivery.id and early_try.ended_ms is null";
  const isTried = `state = 'waiting' and exists (${tried})`;
  database.exec(`update delivery set (mark, session, sending_ms) = (${tried}), state = 'unconfirmed', reason = 'restored from a copy'
    where ${isTried} and not exists (select 1 from early_try join delivery as other on other.session = early_try.session and other.state in ('sending', 'arrived', 'unconfirmed') where early_try.delivery = delivery.id and early_try.ended_ms is null)`);
  database.prepare(`update delivery set (mark, session, sending_ms) = (${tried}), state = 'cancelled', reason = 'restored from a copy, may have been sent', ended_ms = ? where ${isTried}`).run(nowMilliseconds);
  database.prepare("update early_try set outcome = 'restored', ended_ms = ? where ended_ms is null").run(nowMilliseconds);
}
