import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { OwnReminder, OwnReminderStore, ReminderCancelled, SentReminder } from "../../core/ports/own-reminders.ts";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, unknown>>;

const isWaiting = "sent_ms is null and cancelled_ms is null";
// A bot that is being removed gets nothing more, and it keeps its reminders if the removal doesn't end.
const waitingOfTeam = `from own_reminder join bot on bot.id = own_reminder.bot where ${isWaiting} and bot.removed_ms is null and bot.removing_ms is null and bot.archived_ms is null`;

const reminderOf = (row: Row): OwnReminder => ({ id: Number(row["id"]), text: String(row["text"]), setAtMilliseconds: Number(row["set_ms"]), dueAtMilliseconds: Number(row["due_ms"]) });

// The bot set them after this moment, so it knows that it comes back.
const waitingSince = (bot: string, sinceMilliseconds: string): string => `from own_reminder where own_reminder.bot = ${bot} and ${isWaiting} and own_reminder.set_ms >= ${sinceMilliseconds}`;

export const waitsForReminder = (bot: string, sinceMilliseconds: string): string => `exists (select 1 ${waitingSince(bot, sinceMilliseconds)})`;

// Null also while an earlier one of them is in the queue, because the bot comes back before the next one.
export const nextReminder = (bot: string, sinceMilliseconds: string): string =>
  `(select min(own_reminder.due_ms) ${waitingSince(bot, sinceMilliseconds)} and not exists (select 1 from ${messagesOfReminders(bot, sinceMilliseconds)} and own.ended_ms is null and own.state = 'waiting'))`;

// The messages of these reminders, in the queue, in their turn or after it.
export const messagesOfReminders = (bot: string, sinceMilliseconds: string): string =>
  `delivery as own join message as reminding on reminding.id = own.message join own_reminder on own_reminder.id = reminding.reminder where own.bot = ${bot} and own_reminder.set_ms >= ${sinceMilliseconds}`;

export const reminderColumns = "own_reminder.text as reminder_text, own_reminder.set_ms as reminder_set_ms, own_reminder.due_ms as reminder_due_ms";
export const joinReminder = "left join own_reminder on own_reminder.id = message.reminder";

export const sentReminderOf = (row: Row): { readonly reminder?: SentReminder } =>
  row["reminder_text"] === null ? {} : { reminder: { text: String(row["reminder_text"]), setAtMilliseconds: Number(row["reminder_set_ms"]), dueAtMilliseconds: Number(row["reminder_due_ms"]) } };

// Called inside the transaction that removes the bot.
export const cancelRemindersOf = (database: DatabaseSync, bot: number, nowMilliseconds: number): void =>
  void database.prepare(`update own_reminder set cancelled_ms = ? where bot = ? and ${isWaiting}`).run(nowMilliseconds, bot);

// The message that the hour put in the queue, and not one that the user sent again, which has a later time.
const itsDelivery = "delivery join message on message.id = delivery.message join own_reminder on own_reminder.id = message.reminder and own_reminder.sent_ms = message.created_ms";

// One that was due may have gone out after the copy was made, and nobody can tell.
export const cancelDueReminders = (database: DatabaseSync, nowMilliseconds: number): void =>
  void database.prepare(`update own_reminder set cancelled_ms = ?1 where due_ms <= ?1 and ${isWaiting}`).run(nowMilliseconds);

export function createOwnReminderStore(database: DatabaseSync): OwnReminderStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);

  function botOf(session: number): number | null {
    const row = one("select bot.id from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null", session);
    return row ? Number(row["id"]) : null;
  }

  // A message in doubt isn't here, or it could hold the bot for ever.
  const waitingOf = (bot: number): readonly OwnReminder[] => [
    ...all(`select own_reminder.* from ${itsDelivery} where delivery.bot = ? and delivery.state = 'waiting' order by own_reminder.due_ms, own_reminder.id`, bot).map((row) => ({ ...reminderOf(row), isInQueue: true as const })),
    ...all(`select * from own_reminder where bot = ? and ${isWaiting} order by due_ms, id`, bot).map(reminderOf),
  ];

  function cancelInQueue(bot: number, reminder: number, reason: string, nowMilliseconds: number): ReminderCancelled {
    const row = one(`select delivery.id, delivery.state from ${itsDelivery} where delivery.bot = ? and own_reminder.id = ?`, bot, reminder);
    if (row?.["state"] === "cancelled") return "alreadyCancelled";
    if (row?.["state"] !== "waiting") return "alreadySent";
    run("update delivery set state = 'cancelled', reason = ?, ended_ms = ?, next_ms = null where id = ?", reason, nowMilliseconds, Number(row["id"]));
    return "cancelled";
  }

  function cancelOf(bot: number, reminder: number, reason: string, nowMilliseconds: number): ReminderCancelled {
    const row = one("select sent_ms, cancelled_ms from own_reminder where id = ? and bot = ?", reminder, bot);
    if (!row) return "notFound";
    if (row["sent_ms"] !== null) return cancelInQueue(bot, reminder, reason, nowMilliseconds);
    if (row["cancelled_ms"] !== null) return "alreadyCancelled";
    run("update own_reminder set cancelled_ms = ? where id = ?", nowMilliseconds, reminder);
    return "cancelled";
  }

  return {
    add: ({ session, text, afterMilliseconds, most }, nowMilliseconds) =>
      inTransaction(database, () => {
        const bot = botOf(session);
        if (bot === null) return { kind: "sessionEnded" };
        const waiting = waitingOf(bot);
        const same = waiting.find((reminder) => reminder.text === text);
        if (same) return { kind: "alreadyThere", reminder: same };
        if (waiting.length >= most) return { kind: "tooMany" };
        const dueAtMilliseconds = nowMilliseconds + afterMilliseconds;
        const id = Number(run("insert into own_reminder (bot, text, set_ms, due_ms) values (?, ?, ?, ?)", bot, text, nowMilliseconds, dueAtMilliseconds).lastInsertRowid);
        return { kind: "added", reminder: { id, text, setAtMilliseconds: nowMilliseconds, dueAtMilliseconds } };
      }),

    listOf: (session) => {
      const bot = botOf(session);
      return bot === null ? null : waitingOf(bot);
    },

    cancelAsBot: (session, reminder, nowMilliseconds) =>
      inTransaction(database, () => {
        const bot = botOf(session);
        return bot === null ? "sessionEnded" : cancelOf(bot, reminder, reasonTexts.cancelledByAuthor, nowMilliseconds);
      }),

    cancel: (bot, reminder, nowMilliseconds) => inTransaction(database, () => cancelOf(bot, reminder, reasonTexts.cancelledByUser, nowMilliseconds)),

    waiting: () => {
      const rows = all(`select own_reminder.* ${waitingOfTeam} order by due_ms, own_reminder.id`);
      return new Map([...Map.groupBy(rows, ({ bot }) => Number(bot))].map(([bot, own]) => [bot, own.map(reminderOf)]));
    },

    nextAtMilliseconds: () => {
      const next = one(`select min(due_ms) as next ${waitingOfTeam}`)?.["next"];
      return typeof next === "number" ? next : null;
    },

    sendDue: (textFor, nowMilliseconds) =>
      inTransaction(database, () => {
        const due = all(`select own_reminder.*, bot.project ${waitingOfTeam} and due_ms <= ? order by due_ms, own_reminder.id`, nowMilliseconds);
        due.forEach((row) => {
          const reminder = reminderOf(row);
          const [project, bot] = [Number(row["project"]), Number(row["bot"])];
          const message = run("insert into message (project, author, text, created_ms, reminder) values (?, 'app', ?, ?, ?)", project, textFor(reminder), nowMilliseconds, reminder.id).lastInsertRowid;
          run("insert into delivery (message, project, bot) values (?, ?, ?)", message, project, bot);
          run("update own_reminder set sent_ms = ? where id = ?", nowMilliseconds, reminder.id);
        });
        return due.length;
      }),
  };
}
