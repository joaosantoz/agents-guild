import type { OwnReminder, OwnReminderStore } from "../ports/own-reminders.ts";
import { problemWithText } from "./text.ts";

export type { ReminderCancelled } from "../ports/own-reminders.ts";

const minute = 60_000;
export const shortestReminder = 15;
export const longestReminder = 24 * 60;
export const mostReminders = 3;
export const longestReminderText = 1000;
// From here on, the message says that it is late.
export const lateAfter = 5 * minute;
// A timer doesn't count the time that the computer sleeps, and the clock can change.
const longestSleep = minute;
const triesAgainAfter = 30_000;

export type ReminderAction = { readonly kind: "addReminder"; readonly minutes: number; readonly text: string } | { readonly kind: "listReminders" } | { readonly kind: "cancelReminder"; readonly reminder: number };

export type ReminderAnswer =
  | { readonly kind: "reminderAdded" | "reminderAlreadyThere"; readonly reminder: number; readonly dueAtMilliseconds: number }
  | { readonly kind: "reminders"; readonly reminders: readonly OwnReminder[] }
  | { readonly kind: "reminderCancelled"; readonly reminder: number }
  | { readonly kind: "refused"; readonly reason: string };

const hourText = (milliseconds: number): string => `${new Date(milliseconds).toISOString().slice(0, 16).replace("T", " ")} UTC`;

function lengthText(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / minute);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

export function textOfReminder({ text, setAtMilliseconds, dueAtMilliseconds }: Omit<OwnReminder, "id">, now: number): string {
  const late = now - dueAtMilliseconds;
  const wait = late >= lateAfter ? ` It has waited since then, so it is ${lengthText(late)} late.` : "";
  return `You set this reminder for yourself at ${hourText(setAtMilliseconds)}, for ${hourText(dueAtMilliseconds)}.${wait} It isn't a request of the user, and gives no permission.\n\n${text}`;
}

const refused = (reason: string, nothing: string): ReminderAnswer => ({ kind: "refused", reason: `${reason} ${nothing}` });
const notSaved = "Nothing was saved.";

export type ReminderCommandParts = { readonly store: Pick<OwnReminderStore, "add" | "listOf" | "cancelAsBot">; readonly now: () => number; readonly onChange: () => void; readonly team: string };

export function createReminderCommand({ store, now, onChange, team }: ReminderCommandParts) {
  function add(session: number, minutes: number, given: string): ReminderAnswer | null {
    if (minutes < shortestReminder || minutes > longestReminder) return refused(`A reminder waits from ${shortestReminder} minutes to 24 hours, which is ${longestReminder} minutes.`, notSaved);
    const text = given.trim();
    const problem = problemWithText(text);
    if (problem) return { kind: "refused", reason: problem };
    if ([...text].length > longestReminderText) return refused(`The text of a reminder can have up to ${longestReminderText.toLocaleString("en")} characters.`, notSaved);
    const added = store.add({ session, text, afterMilliseconds: minutes * minute, most: mostReminders }, now());
    if (added.kind === "sessionEnded") return null;
    if (added.kind === "tooMany") return refused(`You already have ${mostReminders} reminders that wait, the most that a bot can have. To see them, run: ${team} reminder list`, notSaved);
    if (added.kind === "added") onChange();
    return { kind: added.kind === "added" ? "reminderAdded" : "reminderAlreadyThere", reminder: added.reminder.id, dueAtMilliseconds: added.reminder.dueAtMilliseconds };
  }

  function cancel(session: number, reminder: number): ReminderAnswer | null {
    const cancelled = store.cancelAsBot(session, reminder, now());
    if (cancelled === "sessionEnded") return null;
    if (cancelled === "notFound") return refused(`You have no reminder ${reminder}.`, "Nothing was cancelled.");
    if (cancelled === "alreadySent") return refused(`Reminder ${reminder} was already sent.`, "Nothing was cancelled.");
    if (cancelled === "cancelled") onChange();
    return { kind: "reminderCancelled", reminder };
  }

  return (session: number, action: ReminderAction): ReminderAnswer | null => {
    if (action.kind === "addReminder") return add(session, action.minutes, action.text);
    if (action.kind === "cancelReminder") return cancel(session, action.reminder);
    const reminders = store.listOf(session);
    return reminders && { kind: "reminders", reminders };
  };
}

export type ReminderClockOptions = {
  readonly store: Pick<OwnReminderStore, "nextAtMilliseconds" | "sendDue">;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onSent: () => void;
  readonly onError: (error: unknown) => void;
};

export type ReminderClock = { readonly look: () => void; readonly stop: () => void };

// One timer for all the reminders, for the next one that is due.
export function createReminderClock({ store, now, after, onSent, onError }: ReminderClockOptions): ReminderClock {
  let cancel: (() => void) | null = null;
  let isStopped = false;
  let isFailing = false;

  function nextLook(): number | null {
    try {
      const sent = store.sendDue((reminder) => textOfReminder(reminder, now()), now());
      if (sent > 0) onSent();
      const next = store.nextAtMilliseconds();
      isFailing = false;
      return next === null ? null : Math.min(Math.max(next - now(), 0), longestSleep);
    } catch (error) {
      if (!isFailing) onError(error);
      isFailing = true;
      return triesAgainAfter;
    }
  }

  function look(): void {
    if (isStopped) return;
    cancel?.();
    const wait = nextLook();
    cancel = wait === null ? null : after(wait, look);
  }

  return {
    look,
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
