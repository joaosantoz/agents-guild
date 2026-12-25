import type { DatabaseSync } from "node:sqlite";
import type { UserRules } from "../../core/ports/inbox.ts";
import { withThreads } from "./threads.ts";

export type CallSource = { readonly delivery: number; readonly later?: number } | { readonly message: number; readonly turn: number | null } | { readonly cardChange: number };

// A question that the bot wrote with the command and repeated in the answer of that turn is saved once, at the message of the command.
// The answer is the first message of the thread, or is in the thread.
const wasRepeated = `exists (select 1 from message as asked join delivery on delivery.bot = user_call.bot and asked.created_ms between delivery.sending_ms and delivery.ended_ms join message as answer on answer.id = delivery.answer
  where asked.id = user_call.message and (answer.id = ?1 or delivery.room = (select id from room where first_message = ?1)) and instr(answer.text, user_call.paragraph) > 0)`;

const openCalls = {
  chat: "bot = ?1 and exists (select 1 from delivery where delivery.id = user_call.delivery and delivery.room is null)",
  room: "(exists (select 1 from delivery where delivery.id = user_call.delivery and delivery.room = ?1) or exists (select 1 from message where message.id = user_call.message and message.room = ?1))",
  removedRoom: `(exists (select 1 from delivery where delivery.id = user_call.delivery and delivery.room in ${withThreads("?1")}) or exists (select 1 from message where message.id = user_call.message and message.room in ${withThreads("?1")}))`,
  first: `(coalesce(user_call.message, (select coalesce(message, continues) from later_answer where later_answer.id = user_call.later), (select answer from delivery where delivery.id = user_call.delivery)) = ?1 or ${wasRepeated})`,
  card: "exists (select 1 from card_change where card_change.id = user_call.card_change and card_change.card = ?1)",
  bot: "bot = ?1",
};

export type UserCalls = {
  readonly isUserName: UserRules["isUserName"];
  readonly save: (bot: number, text: string, source: CallSource, nowMilliseconds: number) => boolean;
  readonly closeAnswer: (bot: number, answer: string, sinceMilliseconds: number, nowMilliseconds: number) => void;
  readonly close: (from: keyof typeof openCalls, id: number, nowMilliseconds: number) => void;
};

export function createUserCalls(database: DatabaseSync, { isUserName, callIn }: UserRules): UserCalls {
  // A bot can ask in a room by itself and repeat it in the answer of the same turn. That is one question.
  const wasAskedIn = (turn: number, bot: number, paragraph: string): boolean =>
    database
      .prepare("select 1 from user_call join message on message.id = user_call.message where user_call.done_ms is null and user_call.bot = ? and user_call.paragraph = ? and message.created_ms >= (select sending_ms from delivery where id = ?)")
      .get(bot, paragraph, turn) !== undefined;

  return {
    isUserName,

    save: (bot, text, source, nowMilliseconds) => {
      const names = database.prepare("select name from bot where removed_ms is null and project = (select project from bot where id = ?)").all(bot).map(({ name }) => String(name));
      const paragraph = callIn(text, names);
      if (paragraph === null) return false;
      const { delivery = null, later = null, cardChange = null, message = null }: { readonly [Key in "delivery" | "later" | "cardChange" | "message"]?: number | null } = source;
      const turn = "turn" in source ? source.turn : delivery;
      if (later === null && turn !== null && wasAskedIn(turn, bot, paragraph)) return true;
      database.prepare("insert into user_call (project, bot, delivery, later, card_change, message, paragraph, created_ms) select project, id, ?, ?, ?, ?, ?, ? from bot where id = ?").run(delivery, later, cardChange, message, paragraph, nowMilliseconds, bot);
      return true;
    },

    closeAnswer: (bot, answer, sinceMilliseconds, nowMilliseconds) =>
      void database
        .prepare("update user_call set done_ms = ? where done_ms is null and bot = ? and later is null and delivery in (select delivery.id from delivery join message on message.id = delivery.answer where delivery.bot = ? and delivery.ended_ms >= ? and message.text = ?)")
        .run(nowMilliseconds, bot, bot, sinceMilliseconds, answer),

    close: (from, id, nowMilliseconds) => void database.prepare(`update user_call set done_ms = ?2 where done_ms is null and ${openCalls[from]}`).run(id, nowMilliseconds),
  };
}
