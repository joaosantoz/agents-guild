import { elementsOf, type Part, partsOf, plainText, runLength } from "./inline.ts";

export type Side = "start" | "center" | "end";
export type Item = { readonly number: string | null; readonly isDone: boolean | null; readonly blocks: readonly Block[] };
export type Block =
  | { readonly kind: "paragraph"; readonly parts: readonly Part[] }
  | { readonly kind: "title"; readonly level: number; readonly parts: readonly Part[] }
  | { readonly kind: "list"; readonly isOrdered: boolean; readonly items: readonly Item[] }
  | { readonly kind: "quote"; readonly blocks: readonly Block[] }
  | { readonly kind: "code"; readonly language: string; readonly text: string }
  | { readonly kind: "table"; readonly sides: readonly Side[]; readonly head: readonly (readonly Part[])[]; readonly rows: readonly (readonly (readonly Part[])[])[] }
  | { readonly kind: "line" };

const longestText = 200_000;
const deepest = 6;
const mostColumns = 30;
const mostRows = 500;
// Of the whole message, because a short text can have many small tables.
const mostElements = 5000;
const elementsOfCode = 7;

class OverLimit extends Error {}

type Elements = { left: number; readonly hasPaths: boolean };

function spend(elements: Elements, count: number): void {
  elements.left -= count;
  if (elements.left < 0) throw new OverLimit();
}

function spentParts(text: string, elements: Elements): readonly Part[] {
  const parts = partsOf(text, elements.hasPaths);
  spend(elements, elementsOf(parts));
  return parts;
}

const isBlank = (line: string): boolean => line.trim() === "";

function indentOf(line: string): number {
  let at = 0;
  while (line[at] === " " || line[at] === "\t") at += 1;
  return at;
}

const isRule = (line: string): boolean => {
  const sign = line[indentOf(line)] ?? "";
  if (sign !== "-" && sign !== "*" && sign !== "_") return false;
  let count = 0;
  for (const letter of line) {
    if (letter === sign) count += 1;
    else if (!isBlank(letter)) return false;
  }
  return count >= 3;
};

type Fence = { readonly sign: string; readonly length: number; readonly indent: number; readonly language: string };

function fenceOf(line: string): Fence | null {
  const indent = indentOf(line);
  const sign = line[indent] ?? "";
  if (sign !== "`" && sign !== "~") return null;
  const length = runLength(line, indent);
  const language = line.slice(indent + length).trim();
  return length < 3 || (sign === "`" && language.includes("`")) ? null : { sign, length, indent, language };
}

function closes(line: string, { sign, length }: Fence): boolean {
  const text = line.trim();
  return text[0] === sign && runLength(text, 0) === text.length && text.length >= length;
}

function titleOf(line: string): { readonly level: number; readonly text: string } | null {
  const start = indentOf(line);
  if (line[start] !== "#") return null;
  const level = runLength(line, start);
  const text = line.slice(start + level);
  return level <= 6 && /^\s/.test(text) && !isBlank(text) ? { level, text: text.trim() } : null;
}

type Marker = { readonly indent: number; readonly width: number; readonly number: string | null };

function markerOf(line: string): Marker | null {
  const indent = indentOf(line);
  if (!/[-*+\d]/.test(line[indent] ?? "")) return null;
  const [mark] = /^(?:[-*+]|\d{1,9}[.)])(?=\s|$)/.exec(line.slice(indent, indent + 11)) ?? [];
  if (mark === undefined || isRule(line)) return null;
  return { indent, width: indent + mark.length + 1, number: mark.length > 1 ? mark : null };
}

function cellsOf(line: string): readonly string[] {
  const cells = [""];
  const text = line.trim();
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "\\") {
      if (text[at + 1] === "|") {
        cells.push(`${cells.pop() ?? ""}${text.slice(from, at)}`);
        from = at + 1;
      }
      at += 1;
    } else if (text[at] === "|") {
      cells.push(`${cells.pop() ?? ""}${text.slice(from, at)}`.trim(), "");
      from = at + 1;
    }
  }
  cells.push(`${cells.pop() ?? ""}${text.slice(from)}`.trim());
  if (cells[0] === "" && text.startsWith("|")) cells.shift();
  if (cells.at(-1) === "" && text.endsWith("|")) cells.pop();
  return cells;
}

function sidesOf(line: string | undefined): readonly Side[] | null {
  if (!line?.includes("-") || !line.includes("|")) return null;
  const cells = cellsOf(line);
  if (!cells.every((cell) => /^:?-+:?$/.test(cell))) return null;
  return cells.map((cell) => {
    if (!cell.endsWith(":")) return "start";
    return cell.startsWith(":") ? "center" : "end";
  });
}

function tableAt(lines: readonly string[], start: number, elements: Elements): { readonly table: Block; readonly end: number } | null {
  const line = lines[start] ?? "";
  const sides = line.includes("|") ? sidesOf(lines[start + 1]) : null;
  const head = sides && cellsOf(line);
  if (!sides || head?.length !== sides.length) return null;
  let end = start + 2;
  while (lines[end]?.includes("|")) end += 1;
  const rows = lines.slice(start + 2, end).map(cellsOf);
  const columns = Math.max(head.length, ...rows.map((row) => row.length));
  if (columns > mostColumns || rows.length > mostRows) throw new OverLimit();
  spend(elements, (rows.length + 1) * (columns + 1) + 4);
  const all = Array.from({ length: columns }, (_, column) => column);
  const drawn = (row: readonly string[]) => all.map((column) => spentParts(row[column] ?? "", elements));
  return { table: { kind: "table", sides: all.map((column) => sides[column] ?? "start"), head: drawn(head), rows: rows.map(drawn) }, end };
}

const withoutIndent = (line: string, width: number): string => line.slice(Math.min(indentOf(line), width));
const isQuoted = (line: string): boolean => line.trimStart().startsWith(">");

function listAt(lines: readonly string[], start: number, first: Marker, depth: number, elements: Elements): { readonly list: Block; readonly end: number } {
  const isOrdered = first.number !== null;
  const items: Item[] = [];
  let at = start;
  let marker: Marker | null = first;
  while (marker && (marker.number !== null) === isOrdered) {
    const { indent, width, number } = marker;
    const own = [(lines[at] ?? "").slice(width)];
    at += 1;
    let fence = fenceOf(own[0] ?? "");
    while (at < lines.length && (isBlank(lines[at] ?? "") || indentOf(lines[at] ?? "") > indent)) {
      const line = withoutIndent(lines[at] ?? "", width);
      if (fence) fence = closes(line, fence) ? null : fence;
      else fence = fenceOf(line);
      own.push(line);
      at += 1;
    }
    const task = /^\[([ xX])\]\s/.exec(own[0]?.trimStart().slice(0, 4) ?? "");
    const text = own[0]?.trimStart() ?? "";
    spend(elements, 3);
    items.push({ number, isDone: task ? task[1] !== " " : null, blocks: blocksOf([task ? text.slice(4) : text, ...own.slice(1)], depth + 1, elements) });
    marker = markerOf(lines[at] ?? "");
  }
  return { list: { kind: "list", isOrdered, items }, end: at };
}

function blocksOf(lines: readonly string[], depth: number, elements: Elements): readonly Block[] {
  if (depth > deepest) throw new OverLimit();
  const blocks: Block[] = [];
  let written: string[] = [];
  let at = 0;

  function flush(): void {
    const text = written.join("\n").trimEnd();
    if (text) {
      spend(elements, 1);
      blocks.push({ kind: "paragraph", parts: spentParts(text, elements) });
    }
    written = [];
  }

  function add(block: Block, end: number): void {
    flush();
    spend(elements, block.kind === "code" ? elementsOfCode : 1);
    blocks.push(block);
    at = end;
  }

  while (at < lines.length) {
    const line = lines[at] ?? "";
    const fence = fenceOf(line);
    const title = titleOf(line);
    const marker = markerOf(line);
    const table = fence || title || isRule(line) || isQuoted(line) ? null : tableAt(lines, at, elements);
    if (isBlank(line)) {
      flush();
      at += 1;
    } else if (fence) {
      let end = at + 1;
      while (end < lines.length && !closes(lines[end] ?? "", fence)) end += 1;
      add({ kind: "code", language: fence.language, text: lines.slice(at + 1, end).map((one) => withoutIndent(one, fence.indent)).join("\n") }, end + 1);
    } else if (title) add({ kind: "title", level: title.level, parts: spentParts(title.text, elements) }, at + 1);
    else if (isRule(line)) add({ kind: "line" }, at + 1);
    else if (isQuoted(line)) {
      let end = at;
      while (end < lines.length && isQuoted(lines[end] ?? "")) end += 1;
      add({ kind: "quote", blocks: blocksOf(lines.slice(at, end).map((one) => one.trimStart().replace(/^> ?/, "")), depth + 1, elements) }, end);
    } else if (table) add(table.table, table.end);
    // A year at the beginning of a line, such as 1986., doesn't begin a list in the middle of a paragraph.
    else if (marker && (!written.length || marker.number === null || /^1[.)]$/.test(marker.number))) {
      const { list, end } = listAt(lines, at, marker, depth, elements);
      add(list, end);
    } else {
      written.push(line);
      at += 1;
    }
  }
  flush();
  return blocks;
}

// Null is a text over the limits, which the page shows as it was written. Only the message of a bot has paths that open.
export function readFormatted(text: string, hasPaths = false): readonly Block[] | null {
  if (text.length > longestText) return null;
  try {
    return blocksOf(text.split("\n"), 0, { left: mostElements, hasPaths });
  } catch (error) {
    if (error instanceof OverLimit) return null;
    throw error;
  }
}

function wordsOf(block: Block): string {
  if (block.kind === "line") return "";
  if (block.kind === "code") return `${block.language} ${block.text}`;
  if (block.kind === "quote") return block.blocks.map(wordsOf).join(" ");
  if (block.kind === "list") return block.items.map(({ number, blocks }) => [number ?? "", ...blocks.map(wordsOf)].join(" ")).join(" ");
  if (block.kind === "table") return [block.head, ...block.rows].flat().map(plainText).join(" ");
  return plainText(block.parts);
}

const longestLine = 1000;

// One line for the list of conversations, without the signs that were understood.
export function oneLine(text: string): string {
  const cut = text.slice(0, longestLine);
  const isOpen = cut.split("```").length % 2 === 0;
  // The server cuts this text, so a block of code may not end. Its signs and its language say nothing in a row.
  const start = isOpen ? `${cut.slice(0, cut.lastIndexOf("```"))}${cut.slice(cut.lastIndexOf("```")).replace(/^`+\S*/, "")}` : cut;
  return (readFormatted(start)?.map(wordsOf).join(" ") ?? start).replace(/\s+/g, " ").trim();
}
