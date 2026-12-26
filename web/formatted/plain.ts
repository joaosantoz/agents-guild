import { type Block, readFormatted } from "./blocks.ts";
import { plainText } from "./inline.ts";

export type Cut = { readonly before: boolean; readonly after: boolean };

const longestLine = 1000;
const mostKept = 500;
const whole: Cut = { before: false, after: false };

export const joined = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

const firstLineOf = (text: string): string => text.split("\n").find((line) => line.trim()) ?? "";

// A table can lose its first lines in the cut, and then it is read as a paragraph.
const withoutBars = (text: string): string => text.split("\n").map((line) => (/^\s*\|.*\|/.test(line) ? line.replaceAll(/\|(\s*:?-+:?\s*(?=\||$))*/g, " ") : line)).join("\n");

function wordsOf(block: Block, isCut: boolean): string {
  if (block.kind === "line") return "";
  if (block.kind === "code") return block.text;
  if (block.kind === "quote") return block.blocks.map((one) => wordsOf(one, isCut)).join(" ");
  if (block.kind === "list") return block.items.map(({ number, blocks }) => [number ?? "", ...blocks.map((one) => wordsOf(one, isCut))].join(" ")).join(" ");
  if (block.kind === "table") return [block.head, ...block.rows].flat().map(plainText).join(" ");
  const text = plainText(block.parts);
  return isCut ? withoutBars(text) : text;
}

// The pair of a sign can be in the part that was cut.
function withoutLonelySigns(text: string, { before, after }: Cut): string {
  const opened = after ? text.replaceAll(/(^|[\s(])(?:\*\*|__|~~|`+|\*(?=\p{L}))(?=\S)/gu, "$1").replace(/(^|[\s(])\[([^[\]]*)\]\([^)\s]*$/, "$1$2").replace(/\s(?:\*+|_+|~~|`+|#+)$/, "") : text;
  return before ? opened.replaceAll(/(?<=[^\s*_~`])(?:\*\*|__|~~|`+)(?=[\s.,;:!?)]|$)/g, "").replace(/^([^[\]\n]*)\]\([^)\s]*\)/, "$1") : opened;
}

function read(text: string, cut: Cut): string {
  const start = text.slice(0, longestLine);
  const isCut = cut.before || cut.after;
  const isOpen = start.split("```").length % 2 === 0;
  // A block of code that doesn't end can be in one line, with its language.
  const closed = isOpen ? `${start.slice(0, start.lastIndexOf("```"))}${start.slice(start.lastIndexOf("```")).replace(/^`+\S*/, "")}` : start;
  const blocks = readFormatted(closed);
  const [first] = blocks ?? [];
  const isOnlyCode = first?.kind === "code" && blocks?.every(({ kind }) => kind === "code");
  const words = isOnlyCode ? firstLineOf(first.text) : (blocks?.map((block) => wordsOf(block, isCut)).join(" ") ?? closed);
  return joined(withoutLonelySigns(words, cut));
}

const kept = new Map<string, string>();

// A text in one line, for the list, a room and a result of the search, without the signs that were understood. The list draws at each change of a bot, so the result is kept.
export function oneLine(text: string, cut: Cut = whole): string {
  const key = `${Number(cut.before)}${Number(cut.after)}${text}`;
  const known = kept.get(key);
  if (known !== undefined) return known;
  if (kept.size >= mostKept) kept.clear();
  const line = read(text, cut);
  kept.set(key, line);
  return line;
}

// The server keeps 200 letters of the last message, and doesn't cut a letter of more than one sign in the middle.
export const lastLine = (text: string): string => oneLine(text, { before: false, after: [...text].length > 185 });
