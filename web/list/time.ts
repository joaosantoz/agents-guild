const weekday = 7;

const midnight = (milliseconds: number): number => new Date(milliseconds).setHours(0, 0, 0, 0);

export const hourText = (milliseconds: number): string => new Date(milliseconds).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// The date and the hour of a moment of any day.
export const longText = (milliseconds: number): string => `${new Date(milliseconds).toLocaleDateString("en", { dateStyle: "medium" })}, ${hourText(milliseconds)}`;

// The days are counted from midnight to midnight, and a day of 23 or 25 hours is still one day.
export function dayText(milliseconds: number, now: number): string {
  const days = Math.round((midnight(now) - midnight(milliseconds)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < weekday) return new Date(milliseconds).toLocaleDateString("en", { weekday: "long" });
  const isThisYear = new Date(milliseconds).getFullYear() === new Date(now).getFullYear();
  return new Date(milliseconds).toLocaleDateString("en", { month: "short", day: "numeric", ...(!isThisYear && { year: "numeric" }) });
}

export function whenText(milliseconds: number, now: number): string {
  const day = dayText(milliseconds, now);
  return day === "Today" ? hourText(milliseconds) : day;
}

const unbroken = (text: string): string => text.replaceAll(" ", "\u00a0");
const dateText = (milliseconds: number): string => new Date(milliseconds).toLocaleDateString("en", { month: "short", day: "numeric" });

// For a moment that can be of another day, also one that comes. It never goes over two lines.
export const momentText = (milliseconds: number, now: number): string => unbroken(midnight(milliseconds) === midnight(now) ? hourText(milliseconds) : `${dateText(milliseconds)}, ${hourText(milliseconds)}`);

// The same moment in a list that can be of any year.
export function stampText(milliseconds: number, now: number): string {
  return new Date(milliseconds).getFullYear() === new Date(now).getFullYear() ? momentText(milliseconds, now) : unbroken(longText(milliseconds));
}

export const atText = (milliseconds: number, now: number): string => unbroken(midnight(milliseconds) === midnight(now) ? `at ${hourText(milliseconds)}` : `at ${hourText(milliseconds)} on ${dateText(milliseconds)}`);
