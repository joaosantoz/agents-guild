export type OwnReminder = { readonly id: number; readonly text: string; readonly setAtMilliseconds: number; readonly dueAtMilliseconds: number };

// What the page shows of a message that was a reminder.
export type SentReminder = Omit<OwnReminder, "id">;

export type AddedReminder =
  | { readonly kind: "added" | "alreadyThere"; readonly reminder: OwnReminder }
  | { readonly kind: "tooMany" }
  | { readonly kind: "sessionEnded" };

export type ReminderCancelled = "cancelled" | "alreadyCancelled" | "alreadySent" | "notFound";

export type OwnReminderStore = {
  readonly add: (asked: { readonly session: number; readonly text: string; readonly afterMilliseconds: number; readonly most: number }, nowMilliseconds: number) => AddedReminder;
  // Null when the session ended.
  readonly listOf: (session: number) => readonly OwnReminder[] | null;
  readonly cancelAsBot: (session: number, reminder: number, nowMilliseconds: number) => ReminderCancelled | "sessionEnded";
  readonly cancel: (bot: number, reminder: number, nowMilliseconds: number) => ReminderCancelled;
  // The ones that wait, by bot, the next one first.
  readonly waiting: () => ReadonlyMap<number, readonly OwnReminder[]>;
  readonly nextAtMilliseconds: () => number | null;
  // Takes each one that is due and puts its message in the queue, in one transaction. Returns how many.
  readonly sendDue: (textFor: (reminder: OwnReminder) => string, nowMilliseconds: number) => number;
};
