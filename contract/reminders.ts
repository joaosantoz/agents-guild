export type ReminderAction = { readonly kind: "addReminder"; readonly minutes: number; readonly text: string } | { readonly kind: "listReminders" } | { readonly kind: "cancelReminder"; readonly reminder: number };

export type ReminderView = { readonly id: number; readonly text: string; readonly setAtMilliseconds: number; readonly dueAtMilliseconds: number };

// A message that was a reminder that the bot set for itself. `text` is only what the bot wrote, without what the app says before it.
export type SentReminder = Omit<ReminderView, "id">;

export type ReminderAnswer =
  | { readonly kind: "reminderAdded" | "reminderAlreadyThere"; readonly reminder: number; readonly dueAtMilliseconds: number }
  | { readonly kind: "reminders"; readonly reminders: readonly ReminderView[] }
  | { readonly kind: "reminderCancelled"; readonly reminder: number };

// The answer to POST /api/team/bots/ID/reminders/REMINDER/cancel. "alreadySent": its message is in the queue or arrived.
export type CancelReminderAnswer = { readonly kind: "cancelled" | "alreadyCancelled" | "alreadySent" };
