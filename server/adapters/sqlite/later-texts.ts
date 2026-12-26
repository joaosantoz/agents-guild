import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Work } from "../../core/ports/background.ts";
import type { LaterText, LaterTextStore, LaterWait, LimitedTurn, Settled } from "../../core/ports/later-texts.ts";
import type { LaterRules } from "../../core/ports/rooms.ts";
import type { LaterLimits } from "./later-limits.ts";
import { waitsForReminder } from "./own-reminders.ts";
import { sentOfRun } from "./results.ts";
import type { RoomQueue } from "./room-queue.ts";
import { inTransaction } from "./rows.ts";
import type { UsageLimits } from "./usage-limits.ts";
import type { UserCalls } from "./user-calls.ts";

type Parts = {
  readonly rooms: Pick<RoomQueue, "answer" | "post">;
  readonly userCalls: UserCalls;
  readonly rules: LaterRules;
  readonly saveDirectAnswer: (delivery: number, text: string, nowMilliseconds: number) => number;
  readonly tellBots: (bots: readonly number[], text: string, nowMilliseconds: number) => void;
  readonly refused: UsageLimits["refused"];
  readonly limitOf: UsageLimits["of"];
  readonly refusedLater: LaterLimits["refused"];
  readonly askToGoOn: (bot: number, text: string, nowMilliseconds: number) => number;
  readonly cancelGoOn: (delivery: number, nowMilliseconds: number) => void;
};

export function saveLeftWorks(database: DatabaseSync, { message, delivery, works }: { readonly message: number; readonly delivery: number; readonly works: readonly Work[] }): void {
  const insert = database.prepare("insert into left_work (message, position, key, kind, name, started_ms, delivery) select ?1, coalesce(max(position) + 1, 0), ?2, ?3, ?4, ?5, ?6 from left_work where message = ?1");
  works.forEach(({ key, kind, name, startedAtMilliseconds }) => insert.run(message, key, kind, name, startedAtMilliseconds, delivery));
}

export function endAllWaits(database: DatabaseSync, nowMilliseconds: number): void {
  database.prepare("update left_work set done_ms = ? where delivery is not null and done_ms is null").run(nowMilliseconds);
  database.exec("delete from later_limit");
}

// After a crash cut a message to go on, the one in its place is of the user, also when it is sent again. No rule of the app cancels it.
const isOfUser = (delivery: string): string => `exists (select 1 from message where message.id = ${delivery}.message and message.author = 'user')`;

// The conversation already has a message to go on. The agent doesn't go on by itself anymore, so only the end of that message ends its waits.
const isPastWaiting = (delivery: string): string => `(${delivery}.state <> 'waiting' or ${isOfUser(delivery)})`;

// The crash that cut the message to go on ended its waits, at the same moment. The one that goes on in its place opens them again. The limit was over before that, so the bot isn't at it anymore.
export const takeUpGoOn = (database: DatabaseSync, cut: number, next: number): void =>
  void database.prepare("update left_work set goes_on = ?1, done_ms = null, refused_ms = null where goes_on = ?2 and done_ms = (select ended_ms from delivery where id = ?2)").run(next, cut);

export function waitingLaterTexts(database: DatabaseSync): readonly LaterWait[] {
  return database
    .prepare(
      `select delivery.id, delivery.bot, bot.agent, bot.folder, delivery.session, session.ended_ms, session.conversation, delivery.mark, delivery.sending_ms,
          json_group_array(left_work.key) as works, json_group_array(left_work.key) filter (where left_work.done_ms is null) as open,
          json_group_array(left_work.key) filter (where left_work.done_ms is null and left_work.goes_on is not null) as asked,
          json_group_array(left_work.key) filter (where left_work.done_ms is null and exists (select 1 from delivery as next where next.id = left_work.goes_on and ${isPastWaiting("next")})) as sent,
          exists (select 1 from session as present where present.bot = bot.id and present.ended_ms is null and present.held = 'stopped') as is_held,
          (select max(asked_ms) from turn_stop where turn_stop.bot = bot.id) as last_stop,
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
      asked: JSON.parse(String(row["asked"])) as readonly string[],
      sent: JSON.parse(String(row["sent"])) as readonly string[],
      isHeldByStop: row["is_held"] === 1,
      lastStopAtMilliseconds: typeof row["last_stop"] === "number" ? row["last_stop"] : null,
    }));
}

// Without the ones that only wait for a message of the user to leave the queue, because nothing is read for them.
export const laterTextsBeingRead = (database: DatabaseSync): readonly LaterWait[] =>
  waitingLaterTexts(database).filter(({ delivery }) =>
    database.prepare(`select 1 from left_work where delivery = ? and done_ms is null and not exists (select 1 from delivery as next where next.id = left_work.goes_on and next.state = 'waiting' and ${isOfUser("next")})`).get(delivery) !== undefined);

export type SavedLaterTexts = LaterTextStore & {
  // Says if the answer to a message to go on entered the room of the answer that it continues.
  readonly enter: (goesOn: number, answer: { readonly text: string; readonly works: readonly Work[] }, nowMilliseconds: number) => boolean;
  // Cancels the message to go on that the app made for a conversation that the bot left. One of the user only stops being tied to the room.
  readonly cancelOfOldConversation: (bot: number, nowMilliseconds: number) => void;
  readonly moveGoOn: (from: number, to: number) => void;
  readonly endGoOn: (goesOn: number, nowMilliseconds: number) => void;
};

export function createLaterTextStore(database: DatabaseSync, { rooms, userCalls, rules, saveDirectAnswer, tellBots, refused, limitOf, refusedLater, askToGoOn, cancelGoOn }: Parts): SavedLaterTexts {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const insert = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);

  function saveDirect(delivery: number, bot: number, continues: number, { turn, text, works }: LaterText, nowMilliseconds: number): void {
    const message = text ? saveDirectAnswer(delivery, text, nowMilliseconds) : null;
    const later = insert("insert into later_answer (delivery, turn, continues, message) values (?, ?, ?, ?)", delivery, turn, continues, message);
    userCalls.save(bot, text, { delivery, later }, nowMilliseconds);
    saveLeftWorks(database, { message: message ?? continues, delivery, works });
  }

  function save({ delivery, ended, later }: Settled, nowMilliseconds: number): void {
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
  }

  const goOnsOf = ({ delivery, ended }: Settled): readonly number[] =>
    database
      .prepare("select distinct goes_on from left_work where delivery = ? and done_ms is null and goes_on is not null and key in (select value from json_each(?))")
      .all(delivery, JSON.stringify(ended))
      .map((row) => Number(row["goes_on"]));

  const sentIn = ({ delivery }: Settled): readonly string[] =>
    database
      .prepare(`select left_work.key from left_work join delivery on delivery.id = left_work.goes_on where left_work.delivery = ? and left_work.done_ms is null and ${isPastWaiting("delivery")}`)
      .all(delivery)
      .map((row) => String(row["key"]));

  // A run that waits for its result reminds the bot, unless a reminder of its own holds that. Any other open message makes it go on too.
  const isBusy = (bot: number): boolean =>
    one(
      `select 1 where exists (select 1 from delivery where bot = ?1 and ended_ms is null)
        or exists (select 1 from card_run where bot = ?1 and ended_ms is null and state = 'open' and not exists (select 1 from run_wait where run_wait.run = card_run.id and let_go_ms is null)
          and not ${waitsForReminder("card_run.bot", sentOfRun("(select max(asked.id) from delivery as asked join message on message.id = asked.message where message.run = card_run.id)"))})`,
      bot,
    ) !== undefined;

  const endGoOn = (goesOn: number, nowMilliseconds: number): void => void database.prepare("update left_work set done_ms = ? where goes_on = ? and done_ms is null").run(nowMilliseconds, goesOn);

  const botOf = (delivery: number): number => Number(one("select bot from delivery where id = ?", delivery)?.["bot"]);

  function goOn({ delivery, turn, works, isOfAnswer }: LimitedTurn, text: string, nowMilliseconds: number): boolean {
    const bot = botOf(delivery);
    // The same turn can have told the works of two answers, and the limit can have stopped more than one turn.
    const known = one("select left_work.goes_on from left_work join delivery on delivery.id = left_work.goes_on where delivery.bot = ? and delivery.ended_ms is null and (left_work.goes_on_turn = ? or delivery.state = 'waiting')", bot, turn)?.["goes_on"];
    if (known === undefined && isBusy(bot)) return false;
    const goesOn = known === undefined ? askToGoOn(bot, text, nowMilliseconds) : Number(known);
    database
      .prepare("update left_work set goes_on = ?1, goes_on_turn = ?2, goes_on_enters = ?3, goes_on_conversation = (select session.conversation from delivery join session on session.id = delivery.session where delivery.id = ?4) where delivery = ?4 and done_ms is null and goes_on is null and key in (select value from json_each(?5))")
      .run(goesOn, turn, Number(isOfAnswer), delivery, JSON.stringify(works));
    return true;
  }

  return {
    waiting: () => waitingLaterTexts(database),

    settle: (settled, nowMilliseconds) =>
      inTransaction(database, () => {
        // The message can have left the queue after the conversation was read. Then its own end settles these works.
        const sent = settled.later ? [] : sentIn(settled);
        const left = { ...settled, ended: settled.ended.filter((key) => !sent.includes(key)) };
        const goOns = goOnsOf(left);
        save(left, nowMilliseconds);
        goOns.forEach((goesOn) => cancelGoOn(goesOn, nowMilliseconds));
      }),

    refused: (turn) =>
      inTransaction(database, () => {
        const { delivery, limit, refusedAtMilliseconds } = turn;
        const bot = botOf(delivery);
        const known = refusedLater(bot, turn) ? "saved" : "known";
        const before = limitOf(bot);
        if (before?.sinceMilliseconds === refusedAtMilliseconds && before.overAtMilliseconds === null) return known;
        const isOver = refused(bot, { ...limit, sinceMilliseconds: refusedAtMilliseconds, refusedAtMilliseconds, next: "hour", question: null });
        if (isOver) return "over";
        return limitOf(bot)?.sinceMilliseconds === before?.sinceMilliseconds ? known : "saved";
      }),

    goOn: (turn, text, nowMilliseconds) => inTransaction(database, () => goOn(turn, text, nowMilliseconds)),

    enter: (goesOn, { text, works }, nowMilliseconds) => {
      const answers = database
        .prepare("select left_work.delivery, left_work.goes_on_turn as turn, min(left_work.goes_on_enters) as enters, delivery.room, json_group_array(left_work.key) as keys from left_work join delivery on delivery.id = left_work.delivery where left_work.goes_on = ? and left_work.done_ms is null group by left_work.delivery")
        .all(goesOn);
      const [answer] = answers;
      if (!answer || answers.length > 1 || answer["room"] === null || answer["enters"] !== 1) return false;
      save({ delivery: Number(answer["delivery"]), ended: JSON.parse(String(answer["keys"])) as readonly string[], later: { turn: String(answer["turn"]), text, works } }, nowMilliseconds);
      return true;
    },

    cancelOfOldConversation: (bot, nowMilliseconds) =>
      database
        .prepare(
          `select distinct next.id, ${isOfUser("next")} as is_of_user from delivery as next join left_work on left_work.goes_on = next.id join session as present on present.bot = next.bot and present.ended_ms is null where next.bot = ? and next.state = 'waiting' and present.conversation is not left_work.goes_on_conversation`,
        )
        .all(bot)
        .forEach((row) => (row["is_of_user"] === 1 ? endGoOn : cancelGoOn)(Number(row["id"]), nowMilliseconds)),

    moveGoOn: (from, to) => void database.prepare("update left_work set goes_on = ? where goes_on = ? and done_ms is null").run(to, from),

    endGoOn,
  };
}
