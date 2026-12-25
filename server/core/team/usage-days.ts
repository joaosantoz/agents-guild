export const twoDigits = (value: number): string => String(value).padStart(2, "0");

// The day is the one of this computer, in its time zone at this moment.
const textOf = (date: Date): string => `${String(date.getFullYear()).padStart(4, "0")}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;

export const dayOf = (milliseconds: number): string => textOf(new Date(milliseconds));

export function dayBefore(milliseconds: number, days: number): string {
  const date = new Date(milliseconds);
  return textOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() - days));
}
