import type { CancelReminderAnswer, ReminderAction } from "../../contract/reminders.ts";
import type { ReminderCancelled } from "../core/team/own-reminders.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

const wholeNumber = /^[1-9]\d{0,14}$/;
const notFound = failure(404, "reminder_not_found", "This bot has no such reminder.");

export function reminderActionOf({ kind, minutes, text, reminder }: Readonly<Record<string, unknown>>): ReminderAction | null {
  if (kind === "listReminders") return { kind };
  if (kind === "addReminder") return Number.isSafeInteger(minutes) && typeof text === "string" ? { kind, minutes: Number(minutes), text } : null;
  return kind === "cancelReminder" && Number.isSafeInteger(reminder) && Number(reminder) > 0 ? { kind, reminder: Number(reminder) } : null;
}

export const reminderRoute = (cancel: (bot: number, reminder: number) => ReminderCancelled): Route => ({
  method: "POST",
  pattern: "/api/team/bots/:id/reminders/:reminder/cancel",
  answer: ({ parameters: { id = "", reminder = "" } }) => {
    const kind = wholeNumber.test(id) && wholeNumber.test(reminder) ? cancel(Number(id), Number(reminder)) : "notFound";
    return kind === "notFound" ? notFound : { status: 200, body: { kind } satisfies CancelReminderAnswer };
  },
});
