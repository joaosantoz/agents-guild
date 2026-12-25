import { hourText as clockText } from "../list/time.ts";

const isSameDay = (one: Date, other: Date) => one.toDateString() === other.toDateString();

function momentOf(milliseconds: number, now: number): { readonly isToday: boolean; readonly text: string } {
  const [moment, present] = [new Date(milliseconds), new Date(now)];
  const hour = clockText(milliseconds);
  if (isSameDay(moment, present)) return { isToday: true, text: hour };
  const isThisYear = moment.getFullYear() === present.getFullYear();
  return { isToday: false, text: `${moment.toLocaleDateString("en", { month: "short", day: "numeric", ...(!isThisYear && { year: "numeric" }) })}, ${hour}` };
}

export const hourText = (milliseconds: number, now: number): string => momentOf(milliseconds, now).text;

export function whenText(verb: string, milliseconds: number, now: number): string {
  const { isToday, text } = momentOf(milliseconds, now);
  return `${verb} ${isToday ? "at" : "on"} ${text}`;
}

// The server chose this day in its own time zone, so the one of the browser never moves it.
export const dayText = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });
