import { normalName } from "../ports/names.ts";

export type WrittenName = { readonly name: string; readonly calls: boolean };
export type PlacedName = WrittenName & { readonly line: number; readonly column: number };

const linksAndAddresses = /\[[^[\]\n]*\](?:\([^()\n]*\)|\[[^[\]\n]*\]|:)|<[^<>\s]+>|\b(?:[a-z][a-z+.-]{0,20}:\/\/|www\.)\S+/gi;
// Up to three underscores beside a name are italics or bold, unless they join it to another word.
const startOfName = /(?<![\p{L}\p{N}\p{M}./\\-]_{0,3}|_{4})@@?(?=[^\s@])/gu;
const restOfWord = /^(?:_{4}|_{0,3}(?:[\p{L}\p{N}\p{M}@]|[-/]+[\p{L}\p{N}_]))/u;

const hiddenBreak = "\v";
const hidden = (text: string): string => text.replaceAll(/[^\n\v]/g, " ").replaceAll("\n", hiddenBreak);

function withoutBlocks(text: string): string {
  let fence: string | null = null;
  const lines = text.split("\n").map((line) => {
    if (fence !== null) {
      const marks = line.trim();
      if (marks.length >= fence.length && marks === fence.charAt(0).repeat(marks.length)) fence = null;
      return "";
    }
    fence = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1] ?? null;
    return fence !== null || /^ {0,3}>/.test(line) ? "" : line;
  });
  return lines.join("\n");
}

function withoutCode(paragraph: string): string {
  const marks = [...paragraph.matchAll(/`+/g)].map(({ 0: { length }, index }) => ({ length, index }));
  const nextOfLength = new Map<number, number>();
  const closings = marks.toReversed().map(({ length, index }) => {
    const closing = nextOfLength.get(length);
    nextOfLength.set(length, index);
    return closing;
  }).toReversed();
  let shown = "";
  let end = 0;
  marks.forEach(({ length, index }, place) => {
    const closing = closings[place];
    if (index < end || closing === undefined || paragraph[index - 1] === "\\") return;
    const next = closing + length;
    shown += paragraph.slice(end, index) + hidden(paragraph.slice(index, next));
    end = next;
  });
  return shown + paragraph.slice(end);
}

const readable = (text: string): string => withoutBlocks(text).split(/\n[^\S\n]*\n/).map((paragraph) => withoutCode(paragraph).replaceAll(linksAndAddresses, hidden)).join("\n\n");

export const withoutCodeAndLinks = (text: string): string => readable(text.replaceAll(hiddenBreak, " "));

function nameAt(text: string, names: readonly string[]): string | null {
  const begins = names.filter((name) => {
    const written = text.slice(0, name.length);
    return written.toLowerCase() === name.toLowerCase() && !restOfWord.test(text.slice(name.length));
  });
  const exact = begins.filter((name) => text.startsWith(name));
  const candidates = exact.length ? exact : begins;
  const longest = Math.max(...candidates.map((name) => name.length));
  const [found, another] = candidates.filter((name) => name.length === longest);
  return found !== undefined && another === undefined ? found : null;
}

export function placesOfNames(text: string, names: readonly string[]): readonly PlacedName[] {
  const shown = withoutCodeAndLinks(normalName(text));
  const longest = Math.max(0, ...names.map((name) => name.length));
  const breaks = /[\n\v]/g;
  const breakAfter = (start: number): number => {
    breaks.lastIndex = start;
    return breaks.exec(shown)?.index ?? Infinity;
  };
  let line = 0;
  let lineStart = 0;
  let nextBreak = breakAfter(0);
  return [...shown.matchAll(startOfName)].flatMap(({ 0: signs, index }) => {
    const start = index + signs.length;
    const name = nameAt(shown.slice(start, start + longest + 10), names);
    if (name === null) return [];
    while (nextBreak < index) {
      line += 1;
      lineStart = nextBreak + 1;
      nextBreak = breakAfter(lineStart);
    }
    return [{ name, calls: signs === "@", line, column: index - lineStart }];
  });
}

export const namesIn = (text: string, names: readonly string[]): readonly WrittenName[] => placesOfNames(text, names).map(({ name, calls }) => ({ name, calls }));
