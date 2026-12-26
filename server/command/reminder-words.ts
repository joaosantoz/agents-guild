import type { ReminderAction, ReminderAnswer } from "../../contract/reminders.ts";

const numberIn = (word: string | undefined): number | null => (word !== undefined && /^\d{1,9}$/.test(word) ? Number(word) : null);

export function reminderActionOf([command, first, second, ...others]: readonly string[]): ReminderAction | null {
  if (others.length) return null;
  if (command === "list") return first === undefined ? { kind: "listReminders" } : null;
  const number = numberIn(first);
  if (number === null) return null;
  if (command === "add") return second === undefined ? null : { kind: "addReminder", minutes: number, text: second };
  return command === "cancel" && second === undefined && number > 0 ? { kind: "cancelReminder", reminder: number } : null;
}

const hour = (milliseconds: number) => new Date(milliseconds).toISOString();

export function reminderText(answer: ReminderAnswer): string {
  if (answer.kind === "reminderCancelled") return `Reminder ${answer.reminder} is cancelled.`;
  if (answer.kind === "reminders") return answer.reminders.map(({ id, dueAtMilliseconds, text, isInQueue }) => `${id}  ${hour(dueAtMilliseconds)}${isInQueue ? "  in the queue" : ""}  ${text.replaceAll(/\s+/g, " ")}`).join("\n") || "You have no reminder that waits.";
  const due = hour(answer.dueAtMilliseconds);
  return answer.kind === "reminderAdded" ? `Reminder ${answer.reminder} is saved. It arrives as a message at ${due}, so you can finish your turn.` : `Reminder ${answer.reminder} already waits with this text, for ${due}. Nothing was saved.`;
}
