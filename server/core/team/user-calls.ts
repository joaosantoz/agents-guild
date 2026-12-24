import type { UserRules } from "../ports/inbox.ts";
import { isValidName, normalName } from "../ports/names.ts";
import { placesOfNames } from "./written-names.ts";

export const longestParagraph = 2000;

export const nameForUser = (name: string): string | null => (isValidName(normalName(name)) ? normalName(name) : null);

export const withoutUser: UserRules = { isUserName: () => false, callIn: () => null };

const isBlank = (line: string): boolean => line.trim() === "";

function cutAround(paragraph: string, place: number, longest: number): string {
  if (paragraph.length <= longest) return paragraph;
  const start = Math.max(0, Math.min(place - longest / 4, paragraph.length - longest));
  const end = start + longest;
  return `${start > 0 ? "…" : ""}${paragraph.slice(start, end).toWellFormed()}${end < paragraph.length ? "…" : ""}`;
}

const offsetOf = (lines: readonly string[], line: number, column: number): number => lines.slice(0, line).reduce((total, { length }) => total + length + 1, column);

function lastCallIn(text: string, name: string, bots: readonly string[]) {
  return placesOfNames(text, [name, ...bots.map(normalName)]).findLast((written) => written.calls && written.name === name);
}

export function cutAroundCall(paragraph: string, name: string, bots: readonly string[], longest: number): string {
  if (paragraph.length <= longest) return paragraph;
  const call = lastCallIn(paragraph, name, bots);
  const place = call ? offsetOf(paragraph.split("\n"), call.line, call.column) : paragraph.toLowerCase().lastIndexOf(`@${name.toLowerCase()}`);
  return cutAround(paragraph, Math.max(0, place), longest);
}

function paragraphAt(text: string, line: number, column: number): string {
  const lines = text.split("\n");
  const first = lines.slice(0, line).findLastIndex(isBlank) + 1;
  const next = lines.slice(line).findIndex(isBlank);
  return cutAround(lines.slice(first, next === -1 ? undefined : line + next).join("\n"), offsetOf(lines.slice(first), line - first, column), longestParagraph).trim();
}

export function userRules(name: string): UserRules {
  const isUserName = (other: string) => normalName(other).toLowerCase() === name.toLowerCase();
  return {
    isUserName,
    callIn: (given, bots) => {
      if (bots.some(isUserName)) return null;
      const text = normalName(given);
      const last = lastCallIn(text, name, bots);
      return last ? paragraphAt(text, last.line, last.column) : null;
    },
  };
}
