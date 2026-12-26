import { addressOf } from "../formatted/address.ts";
import { type FilePath, pathOf } from "../formatted/path.ts";

export type Named = { readonly kind: "path"; readonly file: FilePath } | { readonly kind: "address"; readonly href: string };
// `start` and `end` are in the text that was read.
export type Found = Named & { readonly start: number; readonly end: number };

type Span = { readonly start: number; readonly end: number };

const mostRead = 4200;
const address = /https?:\/\/[^\s"'`<>\\]+/gi;
const quotes = ["`", '"', "'"];
const betweenWords = /[\s"'`<>()[\]{}|,;=]/;
const afterWord = /[.,;:!?)\]}]+$/;

// The line of the text where the pointer is, never more than a path can have on each side of it.
function lineAround(text: string, at: number): Span {
  const from = Math.max(0, at - mostRead);
  const before = text.slice(from, at).lastIndexOf("\n");
  const after = text.slice(at, at + mostRead).search(/\n/);
  return { start: from + before + 1, end: after < 0 ? Math.min(text.length, at + mostRead) : at + after };
}

function addressAround(text: string, { start, end }: Span, at: number): Found | null {
  for (const match of text.slice(start, end).matchAll(address)) {
    const [whole] = match;
    const hasOpening = whole.includes("(");
    const written = whole.replace(hasOpening ? /[.,;:!?]+$/ : afterWord, "");
    const from = start + match.index;
    const read = at >= from && at < from + written.length ? addressOf(written) : null;
    if (read) return { kind: "address", href: read.href, start: from, end: from + written.length };
  }
  return null;
}

function pathIn(text: string, { start, end }: Span, isWhole: boolean): Found | null {
  const file = pathOf(text.slice(start, end), isWhole);
  return file && { kind: "path", file, start, end };
}

// A path between quotes can have spaces.
function quotedAround(text: string, line: Span, at: number): Found | null {
  for (const quote of quotes) {
    let open = text.indexOf(quote, line.start);
    while (open >= 0 && open < at) {
      const close = text.indexOf(quote, open + 1);
      if (close < 0 || close >= line.end) break;
      if (at < close) {
        const found = pathIn(text, { start: open + 1, end: close }, true);
        if (found) return found;
      }
      open = text.indexOf(quote, close + 1);
    }
  }
  return null;
}

function wordAround(text: string, line: Span, at: number): Found | null {
  let [start, end] = [at, at];
  while (start > line.start && !betweenWords.test(text[start - 1] ?? "")) start -= 1;
  while (end < line.end && !betweenWords.test(text[end] ?? "")) end += 1;
  const written = text.slice(start, end).replace(afterWord, "");
  return at < start + written.length ? pathIn(text, { start, end: start + written.length }, false) : null;
}

// What the text names at one of its letters. `isCode` is for a text that is one piece of code, which can be a path with spaces.
export function namedAt(text: string, at: number, isCode = false): Found | null {
  const line = lineAround(text, at);
  const whole = isCode ? pathIn(text, { start: 0, end: text.length }, true) : null;
  return whole ?? addressAround(text, line, at) ?? quotedAround(text, line, at) ?? wordAround(text, line, at);
}
