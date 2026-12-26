import type { SentState } from "../../contract/conversation.ts";
import type { ReminderView, SentReminder } from "../../contract/reminders.ts";
import type { BotView } from "../../contract/team.ts";
import { elapsedText } from "../agents/rows.ts";
import type { SignText } from "../conversation/signs.ts";
import { atText, momentText } from "../list/time.ts";

const latest = 5 * 60_000;

const nextOf = ({ reminders }: Pick<BotView, "reminders">): ReminderView | null => reminders?.[0] ?? null;

// The day is said only when it isn't today.
export function backAtText(milliseconds: number, now: number): string {
  const moment = momentText(milliseconds, now);
  return moment.includes(",") ? `back ${moment}` : `back at ${moment}`;
}

export function backText(bot: Pick<BotView, "reminders">, now: number): string | null {
  const next = nextOf(bot);
  return next && backAtText(next.dueAtMilliseconds, now);
}

export const dueText = ({ dueAtMilliseconds }: ReminderView, now: number): string => `in ${elapsedText(Math.max(0, dueAtMilliseconds - now))}`;

export const cancelLabel = ({ dueAtMilliseconds }: ReminderView, name: string, now: number): string => `Cancel the reminder of ${name} ${atText(dueAtMilliseconds, now)}`;

export const cancelledText = (name: string, staysStopped: boolean): string => `Cancelled.${staysStopped ? ` ${name} doesn't know it, so it stays stopped until a message arrives.` : ""}`;

export function waitText(name: string, isOff: boolean, isPaused: boolean): string | null {
  if (isOff) return `${name} is off, so they wait until you turn it on.`;
  return isPaused ? "The team is paused, so they wait until you resume it." : null;
}

export function lostRemindersText({ reminders = [] }: Pick<BotView, "reminders">): string {
  if (!reminders.length) return "";
  return reminders.length === 1 ? " Its reminder is lost." : ` Its ${reminders.length} reminders are lost.`;
}

const problems: Partial<Readonly<Record<SentState, string>>> = { failed: "Failed", unconfirmed: "Not confirmed", interrupted: "Interrupted", cancelled: "Cancelled" };

// It arrives as a message of the app, and the sign says who asked for it.
export function reminderSign({ setAtMilliseconds, dueAtMilliseconds }: SentReminder, name: string, state: SentState, atMilliseconds: number, now: number): SignText {
  const late = atMilliseconds - dueAtMilliseconds;
  const problem = problems[state];
  const lateText = late >= latest ? `${elapsedText(late)} late` : null;
  return { lead: `Reminder that ${name} set ${atText(setAtMilliseconds, now)}`, others: [], problems: problem ? [problem] : [], wait: state === "waiting" ? "Waiting" : lateText };
}
