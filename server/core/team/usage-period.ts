import { dayOf, twoDigits } from "./usage-days.ts";

export type AskedPeriod = { readonly from: string; readonly to: string };

// From the first moment, included, to the last one, excluded.
export type UsagePeriod = { readonly fromMilliseconds: number; readonly toMilliseconds: number; readonly days: { readonly from: string; readonly before: string } | null };

type Moment = { readonly kind: "moment"; readonly atMilliseconds: number } | { readonly kind: "refused"; readonly reason: string };

export const quarterOfAnHour = 15 * 60_000;
const longestChange = 12;

export const quarterOf = (milliseconds: number): number => Math.floor(milliseconds / quarterOfAnHour) * quarterOfAnHour;

const hourOf = (date: Date): string => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

export const localText = (milliseconds: number): string => `${dayOf(milliseconds)} ${hourOf(new Date(milliseconds))}`;

const startOfDay = (milliseconds: number): number => {
  const date = new Date(milliseconds);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

const refused = (reason: string) => ({ kind: "refused", reason }) as const;

const clockOf = (minutes: number): string => `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;

function nearestQuarters(day: string, hour: number, minute: number): string {
  const before = hour * 60 + minute - (minute % 15);
  return before + 15 < 24 * 60 ? `${day} ${clockOf(before)} or ${day} ${clockOf(before + 15)}` : `${day} ${clockOf(before)} or the next day at 00:00`;
}

// When the clock goes back, an hour of that day comes twice.
const comesTwice = (atMilliseconds: number, text: string): boolean =>
  Array.from({ length: longestChange }, (_item, index) => (index + 1) * quarterOfAnHour).some((change) => localText(atMilliseconds + change) === text || localText(atMilliseconds - change) === text);

function momentOf(option: string, given: string): Moment {
  const [, day = "", hours, minutes] = /^([12]\d{3}-\d\d-\d\d)(?:[ T](\d\d):(\d\d))?$/.exec(given) ?? [];
  const [year = 0, month = 0, date = 0] = day.split("-").map(Number);
  const start = new Date(year, month - 1, date).getTime();
  if (!day || dayOf(start) !== day) return refused(`${option} isn't a day or an hour that the app knows. Write it as 2026-01-31 or "2026-01-31 06:15".`);
  if (hours === undefined || minutes === undefined) return { kind: "moment", atMilliseconds: start };
  const [hour, minute] = [Number(hours), Number(minutes)];
  if (hour > 23 || minute > 59) return refused(`${option} has an hour that doesn't exist. Write it from 00:00 to 23:45.`);
  if (minute % 15) return refused(`${option} has to be at a quarter of an hour, because the app adds the tokens by quarter. The nearest are ${nearestQuarters(day, hour, minute)}.`);
  const atMilliseconds = new Date(year, month - 1, date, hour, minute).getTime();
  const text = `${day} ${hours}:${minutes}`;
  if (localText(atMilliseconds) !== text) return refused(`${option} doesn't exist: the clock of the server went forward over ${text}. Choose another hour.`);
  if (comesTwice(atMilliseconds, text)) return refused(`${option} is in an hour that came twice, because the clock of the server went back. Choose an hour before or after it.`);
  return { kind: "moment", atMilliseconds };
}

export function usagePeriodOf(asked: AskedPeriod, nowMilliseconds: number): ({ readonly kind: "period" } & UsagePeriod) | { readonly kind: "refused"; readonly reason: string } {
  const from = momentOf("--from", asked.from);
  if (from.kind === "refused") return from;
  const to = momentOf("--to", asked.to);
  if (to.kind === "refused") return to;
  const [fromMilliseconds, toMilliseconds] = [from.atMilliseconds, to.atMilliseconds];
  if (fromMilliseconds >= toMilliseconds) return refused("--from has to be before --to.");
  if (toMilliseconds > nowMilliseconds) return refused(`--to is in the future. On the server it is ${localText(nowMilliseconds)}.`);
  const isOfDays = [fromMilliseconds, toMilliseconds].every((moment) => startOfDay(moment) === moment);
  return { kind: "period", fromMilliseconds, toMilliseconds, days: isOfDays ? { from: dayOf(fromMilliseconds), before: dayOf(toMilliseconds) } : null };
}
