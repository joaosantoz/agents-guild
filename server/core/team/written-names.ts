import { normalName } from "../ports/names.ts";

export type WrittenName = { readonly name: string; readonly calls: boolean };

const linksAndAddresses = /\[[^[\]\n]*\](?:\([^()\n]*\)|\[[^[\]\n]*\]|:)|<[^<>\s]+>|\b(?:[a-z][a-z+.-]{0,20}:\/\/|www\.)\S+/gi;
const startOfName = /(?<![\p{L}\p{N}\p{M}_./\\-])@@?(?=[^\s@])/gu;
const restOfWord = /^(?:[\p{L}\p{N}\p{M}_@]|[-/]+[\p{L}\p{N}_])/u;

const hidden = (text: string): string => " ".repeat(text.length);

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

export function namesIn(text: string, names: readonly string[]): readonly WrittenName[] {
  const shown = readable(normalName(text));
  const longest = Math.max(0, ...names.map((name) => name.length));
  return [...shown.matchAll(startOfName)].flatMap(({ 0: signs, index }) => {
    const start = index + signs.length;
    const name = nameAt(shown.slice(start, start + longest + 10), names);
    return name === null ? [] : [{ name, calls: signs === "@" }];
  });
}
