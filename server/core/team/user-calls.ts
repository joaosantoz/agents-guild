import type { UserRules } from "../ports/inbox.ts";
import { isValidName, normalName } from "../ports/names.ts";
import { placesOfNames } from "./written-names.ts";

export const longestParagraph = 2000;
const beforeTheName = 500;

export const nameForUser = (name: string): string | null => (isValidName(normalName(name)) ? normalName(name) : null);

export const withoutUser: UserRules = { isUserName: () => false, callIn: () => null };

const isBlank = (line: string): boolean => line.trim() === "";

function around(paragraph: string, place: number): string {
  if (paragraph.length <= longestParagraph) return paragraph;
  const start = Math.max(0, Math.min(place - beforeTheName, paragraph.length - longestParagraph));
  const end = start + longestParagraph;
  return `${start > 0 ? "…" : ""}${paragraph.slice(start, end).toWellFormed()}${end < paragraph.length ? "…" : ""}`;
}

function paragraphAt(text: string, line: number, column: number): string {
  const lines = text.split("\n");
  const first = lines.slice(0, line).findLastIndex(isBlank) + 1;
  const next = lines.slice(line).findIndex(isBlank);
  const before = lines.slice(first, line).reduce((total, { length }) => total + length + 1, 0);
  return around(lines.slice(first, next === -1 ? undefined : line + next).join("\n"), before + column).trim();
}

export function userRules(name: string): UserRules {
  const isUserName = (other: string) => normalName(other).toLowerCase() === name.toLowerCase();
  return {
    isUserName,
    callIn: (given, bots) => {
      if (bots.some(isUserName)) return null;
      const text = normalName(given);
      const last = placesOfNames(text, [name, ...bots.map(normalName)]).findLast((written) => written.calls && written.name === name);
      return last ? paragraphAt(text, last.line, last.column) : null;
    },
  };
}
