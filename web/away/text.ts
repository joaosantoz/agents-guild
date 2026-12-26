import { hourText } from "../list/time.ts";

export type Hour = (milliseconds: number) => string;

// Over more than one day an hour alone says too little.
export const hoursOf = (hasDay: boolean): Hour => (milliseconds) =>
  hasDay ? `${new Date(milliseconds).toLocaleDateString("en", { month: "short", day: "numeric" })}, ${hourText(milliseconds)}` : hourText(milliseconds);

export function durationText(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (days) return [`${days} ${days === 1 ? "day" : "days"}`, hours ? `${hours} h` : ""].filter(Boolean).join(" ");
  return [hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ");
}

export const listText = (texts: readonly string[]): string => (texts.length > 1 ? `${texts.slice(0, -1).join(", ")} and ${texts.at(-1)}` : (texts[0] ?? ""));
