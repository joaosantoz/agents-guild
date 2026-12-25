import type { DatabaseSync } from "node:sqlite";
import type { UserRules } from "../../core/ports/inbox.ts";

export type CallSource = { readonly delivery: number; readonly later?: number } | { readonly cardChange: number };

const openCalls = {
  chat: "bot = ?1 and exists (select 1 from delivery where delivery.id = user_call.delivery and delivery.room is null)",
  room: "exists (select 1 from delivery where delivery.id = user_call.delivery and delivery.room = ?1)",
  card: "exists (select 1 from card_change where card_change.id = user_call.card_change and card_change.card = ?1)",
  bot: "bot = ?1",
};

export type UserCalls = {
  readonly isUserName: UserRules["isUserName"];
  readonly save: (bot: number, text: string, source: CallSource, nowMilliseconds: number) => void;
  readonly closeAnswer: (bot: number, answer: string, sinceMilliseconds: number, nowMilliseconds: number) => void;
  readonly close: (from: keyof typeof openCalls, id: number, nowMilliseconds: number) => void;
};

export function createUserCalls(database: DatabaseSync, { isUserName, callIn }: UserRules): UserCalls {
  return {
    isUserName,

    save: (bot, text, source, nowMilliseconds) => {
      const names = database.prepare("select name from bot where removed_ms is null and project = (select project from bot where id = ?)").all(bot).map(({ name }) => String(name));
      const paragraph = callIn(text, names);
      if (paragraph === null) return;
      const [delivery, later, change] = "delivery" in source ? [source.delivery, source.later ?? null, null] : [null, null, source.cardChange];
      database.prepare("insert into user_call (project, bot, delivery, later, card_change, paragraph, created_ms) select project, id, ?, ?, ?, ?, ? from bot where id = ?").run(delivery, later, change, paragraph, nowMilliseconds, bot);
    },

    closeAnswer: (bot, answer, sinceMilliseconds, nowMilliseconds) =>
      void database
        .prepare("update user_call set done_ms = ? where done_ms is null and bot = ? and later is null and delivery in (select delivery.id from delivery join message on message.id = delivery.answer where delivery.bot = ? and delivery.ended_ms >= ? and message.text = ?)")
        .run(nowMilliseconds, bot, bot, sinceMilliseconds, answer),

    close: (from, id, nowMilliseconds) => void database.prepare(`update user_call set done_ms = ?2 where done_ms is null and ${openCalls[from]}`).run(id, nowMilliseconds),
  };
}
