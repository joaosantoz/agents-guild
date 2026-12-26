import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Work } from "../../core/ports/background.ts";
import type { LaterText, LaterTextStore, LaterWait } from "../../core/ports/later-texts.ts";
import type { LaterRules } from "../../core/ports/rooms.ts";
import type { RoomQueue } from "./room-queue.ts";
import { inTransaction } from "./rows.ts";
import type { UserCalls } from "./user-calls.ts";

type Parts = {
  readonly rooms: Pick<RoomQueue, "answer" | "post">;
  readonly userCalls: UserCalls;
  readonly rules: LaterRules;
  readonly saveDirectAnswer: (delivery: number, text: string, nowMilliseconds: number) => number;
  readonly tellBots: (bots: readonly number[], text: string, nowMilliseconds: number) => void;
};

export function saveLeftWorks(database: DatabaseSync, { message, delivery, works }: { readonly message: number; readonly delivery: number; readonly works: readonly Work[] }): void {
  const insert = database.prepare("insert into left_work (message, position, key, kind, name, started_ms, delivery) select ?1, coalesce(max(position) + 1, 0), ?2, ?3, ?4, ?5, ?6 from left_work where message = ?1");
  works.forEach(({ key, kind, name, startedAtMilliseconds }) => insert.run(message, key, kind, name, startedAtMilliseconds, delivery));
}

export const endAllWaits = (database: DatabaseSync, nowMilliseconds: number): void => void database.prepare("update left_work set done_ms = ? where delivery is not null and done_ms is null").run(nowMilliseconds);

export function waitingLaterTexts(database: DatabaseSync): readonly LaterWait[] {
  return database
    .prepare(
      `select delivery.id, delivery.bot, bot.agent, bot.folder, delivery.session, session.ended_ms, session.conversation, delivery.mark, delivery.sending_ms,
          json_group_array(left_work.key) as works, json_group_array(left_work.key) filter (where left_work.done_ms is null) as open,
          (select turn from later_answer where later_answer.delivery = delivery.id order by later_answer.id desc limit 1) as last_turn
        from left_work join delivery on delivery.id = left_work.delivery join bot on bot.id = delivery.bot join session on session.id = delivery.session
        where left_work.delivery in (select delivery from left_work where delivery is not null and done_ms is null) and bot.removed_ms is null
        group by delivery.id order by delivery.id`,
    )
    .all()
    .map((row) => ({
      delivery: Number(row["id"]),
      bot: Number(row["bot"]),
      agent: String(row["agent"]),
      folder: String(row["folder"]),
      session: Number(row["session"]),
      isSessionOpen: row["ended_ms"] === null,
      conversation: typeof row["conversation"] === "string" ? row["conversation"] : null,
      mark: String(row["mark"]),
      sendingAtMilliseconds: Number(row["sending_ms"]),
      works: JSON.parse(String(row["works"])) as readonly string[],
      open: JSON.parse(String(row["open"])) as readonly string[],
      lastTurn: typeof row["last_turn"] === "string" ? row["last_turn"] : null,
    }));
}

export function createLaterTextStore(database: DatabaseSync, { rooms, userCalls, rules, saveDirectAnswer, tellBots }: Parts): LaterTextStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const insert = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);

  function saveDirect(delivery: number, bot: number, continues: number, { turn, text, works }: LaterText, nowMilliseconds: number): void {
    const message = text ? saveDirectAnswer(delivery, text, nowMilliseconds) : null;
    const later = insert("insert into later_answer (delivery, turn, continues, message) values (?, ?, ?, ?)", delivery, turn, continues, message);
    userCalls.save(bot, text, { delivery, later }, nowMilliseconds);
    saveLeftWorks(database, { message: message ?? continues, delivery, works });
  }

  return {
    waiting: () => waitingLaterTexts(database),

    settle: ({ delivery, ended, later }, nowMilliseconds) =>
      inTransaction(database, () => {
        const keys = JSON.stringify(ended);
        const continued = one(
          "select message.id, message.depth from left_work join message on message.id = left_work.message where left_work.delivery = ? and left_work.done_ms is null and left_work.key in (select value from json_each(?)) order by message.depth desc, message.id desc limit 1",
          delivery, keys,
        );
        if (!continued) return;
        database.prepare("update left_work set done_ms = ? where delivery = ? and done_ms is null and key in (select value from json_each(?))").run(nowMilliseconds, delivery, keys);
        if (!later) return;
        const row = one("select delivery.bot, delivery.room, bot.name, (select count(*) from later_answer where later_answer.delivery = delivery.id and message is not null) as posted from delivery join bot on bot.id = delivery.bot where delivery.id = ?", delivery);
        const [bot, room, before, continues] = [Number(row?.["bot"]), Number(row?.["room"]), Number(row?.["posted"]), Number(continued["id"])];
        if (row?.["room"] === null) return saveDirect(delivery, bot, continues, later, nowMilliseconds);
        const { message, because, told } = rooms.answer(delivery, room, later.text, nowMilliseconds, { continues, depth: Number(continued["depth"]) + 1, isOnlyChecked: before >= rules.most });
        const saved = insert("insert into later_answer (delivery, turn, continues, message) values (?, ?, ?, ?)", delivery, later.turn, continues, message);
        if (told) tellBots(told.bots, told.text, nowMilliseconds);
        if (because === null) userCalls.save(bot, later.text, { delivery, later: saved }, nowMilliseconds);
        if (message !== null && before + 1 === rules.most) rooms.post({ room, author: { kind: "app" }, text: rules.textOfLast(String(row?.["name"])), depth: 0 }, nowMilliseconds);
        saveLeftWorks(database, { message: message ?? continues, delivery, works: later.works });
      }),
  };
}
