import { type Address, addressOf, isSameAddress, withoutTurns } from "./address.ts";
import { type FilePath, pathOf } from "./path.ts";

export type Part =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong"; readonly parts: readonly Part[] }
  | { readonly kind: "emphasis"; readonly parts: readonly Part[] }
  // `address` is null when the text of the link already is the address.
  | { readonly kind: "link"; readonly href: string; readonly address: Address | null; readonly parts: readonly Part[] }
  // `written` is null when the text already is the path.
  | { readonly kind: "path"; readonly file: FilePath; readonly written: string | null; readonly parts: readonly Part[] };

type Sign = { readonly kind: "sign"; readonly text: string; readonly opens: boolean; readonly closes: boolean };
type Token = Part | Sign | { readonly kind: "bracket"; readonly text: "[" | "![" } | { readonly kind: "address"; readonly text: string; readonly address: Address };
type Pair = { readonly open: number; readonly close: number; readonly sign: string; readonly kinds: readonly ("strong" | "emphasis")[] };

const deepest = 6;
const kindsOf: Readonly<Record<number, Pair["kinds"]>> = { 1: ["emphasis"], 2: ["strong"], 3: ["strong", "emphasis"] };
const isSpace = (letter: string): boolean => letter === "" || /\s/.test(letter);
const isPunctuation = (letter: string): boolean => /[\p{P}\p{S}]/u.test(letter);
const isWord = (letter: string): boolean => /[\p{L}\p{N}_]/u.test(letter);

export function runLength(text: string, start: number): number {
  let end = start;
  while (end < text.length && text[end] === text[start]) end += 1;
  return end - start;
}

function signOf(text: string, start: number, length: number): Sign {
  const before = text[start - 1] ?? "";
  const after = text[start + length] ?? "";
  const canOpen = !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before));
  const canClose = !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after));
  const isInWord = text[start] === "_" && isWord(before) && isWord(after);
  return { kind: "sign", text: text.slice(start, start + length), opens: canOpen && !isInWord && length <= 3, closes: canClose && !isInWord && length <= 3 };
}

// Each opening sign is looked at once, because it leaves when a pair closes around it.
function pairsOf(tokens: readonly Token[]): readonly Pair[] {
  const pairs: Pair[] = [];
  const opened = new Map<string, number[]>();
  const lastOf = (sign: string): number => opened.get(sign)?.at(-1) ?? -1;

  function close(sign: string, at: number): void {
    const open = lastOf(sign);
    pairs.push({ open, close: at, sign, kinds: kindsOf[sign.length] ?? [] });
    for (const others of opened.values()) while ((others.at(-1) ?? -1) >= open) others.pop();
  }

  tokens.forEach((token, at) => {
    if (token.kind !== "sign") return;
    const { text, opens, closes } = token;
    if (closes && lastOf(text) >= 0) return close(text, at);
    const [one, two] = [text.slice(0, 1), text.slice(0, 2)];
    // The three signs at the end of **bold *and italic*** close two different ones.
    if (closes && text.length === 3 && lastOf(one) >= 0 && lastOf(two) >= 0) {
      const [first, second] = lastOf(one) > lastOf(two) ? [one, two] : [two, one];
      close(first, at);
      return close(second, at);
    }
    if (!opens) return;
    const known = opened.get(text);
    if (known) known.push(at);
    else opened.set(text, [at]);
  });
  return pairs;
}

const plainOf = (token: Token): Part => {
  if (token.kind === "sign" || token.kind === "bracket") return { kind: "text", text: token.text };
  if (token.kind !== "address") return token;
  const { text, address } = token;
  return { kind: "link", href: address.href, address: isSameAddress(text, address) ? null : address, parts: [{ kind: "text", text: withoutTurns(text) }] };
};

function joined(parts: readonly Part[]): readonly Part[] {
  const all: Part[] = [];
  let texts: string[] = [];
  const flush = (): void => {
    if (texts.length) all.push({ kind: "text", text: texts.join("") });
    texts = [];
  };
  for (const part of parts) {
    if (part.kind === "text") texts.push(part.text);
    else {
      flush();
      all.push(part);
    }
  }
  flush();
  return all;
}

function treeOf(tokens: readonly Token[]): readonly Part[] {
  const pairs = pairsOf(tokens);
  const opens = new Map<number, Pair[]>();
  const closes = new Map<number, Pair[]>();
  for (const pair of pairs) {
    opens.set(pair.open, [...(opens.get(pair.open) ?? []), pair]);
    closes.set(pair.close, [...(closes.get(pair.close) ?? []), pair]);
  }
  const levels: { readonly kinds: Pair["kinds"]; readonly parts: Part[] }[] = [{ kinds: [], parts: [] }];
  const tooDeep = new Set<Pair>();
  const add = (part: Part): void => void levels.at(-1)?.parts.push(part);
  tokens.forEach((token, at) => {
    const [opening] = opens.get(at) ?? [];
    const closing = closes.get(at) ?? [];
    if (opening && levels.length <= deepest) levels.push({ kinds: opening.kinds, parts: [] });
    else if (opening) {
      tooDeep.add(opening);
      add(plainOf(token));
    } else if (closing.length) {
      for (const pair of closing) {
        if (tooDeep.has(pair)) add({ kind: "text", text: pair.sign });
        else {
          const { kinds, parts } = levels.pop() ?? { kinds: [], parts: [] };
          add(kinds.reduceRight<Part>((inner, kind) => ({ kind, parts: inner.kind === "text" && inner.text === "" ? joined(parts) : [inner] }), { kind: "text", text: "" }));
        }
      }
    } else add(plainOf(token));
  });
  return joined(levels[0]?.parts ?? []);
}

export const plainText = (parts: readonly Part[]): string => parts.map((part) => ("text" in part ? part.text : plainText(part.parts))).join("");

// The next run of the same length closes a code. Each length has its own list, read once from the start to the end.
function codeEnds(text: string): (start: number, length: number) => number {
  const runs = new Map<number, { readonly at: number[]; next: number }>();
  for (let at = text.indexOf("`"); at >= 0; at = text.indexOf("`", at)) {
    const length = runLength(text, at);
    const known = runs.get(length) ?? { at: [], next: 0 };
    known.at.push(at);
    runs.set(length, known);
    at += length;
  }
  return (start, length) => {
    const known = runs.get(length);
    if (!known) return -1;
    while ((known.at[known.next] ?? Infinity) <= start) known.next += 1;
    return known.at[known.next] ?? -1;
  };
}

function codeIn(text: string): string {
  const isPadded = text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim() !== "";
  return isPadded ? text.slice(1, -1) : text;
}

// It stops before anything that can begin another link, so no letter is read twice.
function destinationEnd(text: string, start: number): number {
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    const letter = text[at] ?? "";
    if (letter === "(") depth += 1;
    if (letter === ")" && depth === 0) return at;
    if (letter === ")") depth -= 1;
    if (/[\s[\]<>`]/.test(letter)) return -1;
  }
  return -1;
}

// "open" counts the parentheses that the word closes less than it opens.
function wordOf(text: string, start: number): { readonly end: number; readonly open: number } {
  let end = start;
  let open = 0;
  while (end < text.length && !/[\s<>"`|[\]]/.test(text[end] ?? "")) {
    if (text[end] === "(") open += 1;
    if (text[end] === ")") open -= 1;
    end += 1;
  }
  return { end, open };
}

// The word without the punctuation at its end.
function bareEnd(text: string, start: number, word = wordOf(text, start)): number {
  let { end, open } = word;
  while (end > start && (/[.,;:!?'*_~]/.test(text[end - 1] ?? "") || (text[end - 1] === ")" && open < 0))) {
    if (text[end - 1] === ")") open += 1;
    end -= 1;
  }
  return end;
}

const beginsAddress = (text: string, at: number): boolean => /^https?:\/\/$/i.test(text.slice(at, at + (text[at + 4] === ":" ? 7 : 8)));

// A path begins where a word begins, and never in the middle of another path, of a code or of an option such as -f.
const beginsPath = (text: string, at: number): boolean => /[\p{L}\p{N}./~_@]/u.test(text[at] ?? "") && !/[\p{L}\p{N}./~@\-)\]`\\]/u.test(text[at - 1] ?? "");

const pathToken = (text: string, isCode: boolean): Part | null => {
  const file = pathOf(text, isCode);
  return file && { kind: "path", file, written: null, parts: [{ kind: isCode ? "code" : "text", text }] };
};

export function partsOf(text: string, hasPaths = false): readonly Part[] {
  const tokens: Token[] = [];
  const brackets: number[] = [];
  const codeEnd = codeEnds(text);
  let hasLink = false;
  // Up to here every word was already tried as a path, so no word is read once for each of its letters.
  let triedTo = 0;
  let from = 0;
  let at = 0;

  // What was read up to here is text, and the token takes the letters up to `end`.
  const add = (token: Token, end: number): void => {
    if (at > from) tokens.push({ kind: "text", text: text.slice(from, at) });
    tokens.push(token);
    hasLink ||= token.kind === "link" || token.kind === "address" || token.kind === "path";
    at = end;
    from = end;
  };

  function closeBracket(): void {
    const open = brackets.pop();
    const end = open !== undefined && text[at + 1] === "(" ? destinationEnd(text, at + 2) : -1;
    const written = end < 0 ? "" : text.slice(at + 2, end);
    const address = addressOf(written);
    const file = hasPaths && !address ? pathOf(written, true) : null;
    if (open === undefined || (!address && !file)) {
      at += 1;
      return;
    }
    if (at > from) tokens.push({ kind: "text", text: text.slice(from, at) });
    from = at;
    const inside = tokens.splice(open).slice(1).flatMap((token): readonly Token[] => {
      if (token.kind === "path") return token.parts;
      return [token.kind === "address" ? { kind: "text", text: token.text } : token];
    });
    const parts = withoutTurnsIn(treeOf(inside));
    const shown = plainText(parts);
    if (address) {
      const link = shown.trim() ? { address: isSameAddress(shown, address) ? null : address, parts } : { address: null, parts: [{ kind: "text", text: address.shown } as const] };
      add({ kind: "link", href: address.href, ...link }, end + 1);
    } else if (file) add({ kind: "path", file, ...(shown.trim() ? { written: shown === written ? null : written, parts } : { written: null, parts: [{ kind: "text", text: written }] }) }, end + 1);
    // A link has no other link inside.
    brackets.length = 0;
  }

  function readAddress(start: number, isClosed: boolean): boolean {
    const end = bareEnd(text, start);
    const written = text.slice(start, end);
    const address = isClosed && text[end] !== ">" ? null : addressOf(written);
    if (address) add({ kind: "address", text: written, address }, isClosed ? end + 1 : end);
    return address !== null;
  }

  function readPath(): boolean {
    const word = wordOf(text, at);
    const end = bareEnd(text, at, word);
    // Only punctuation is left up to the end of the word, so no path begins in it. Without this it is read once for each letter.
    if (end === at) {
      triedTo = word.end;
      return false;
    }
    // _docs/a.md_ is a path in italic, and _docs/a.md is a path that begins with this sign.
    if (text[at] === "_" && /^[.,;:!?'*~)]*_/.test(text.slice(end, end + 8))) {
      triedTo = at + runLength(text, at);
      return false;
    }
    triedTo = Math.max(end, at + 1);
    const token = pathToken(text.slice(at, end), false);
    if (token) add(token, end);
    return token !== null;
  }

  while (at < text.length) {
    if (hasPaths && at >= triedTo && beginsPath(text, at) && readPath()) continue;
    const letter = text[at] ?? "";
    if (letter === "\\") at += 2;
    else if (letter === "`") {
      const length = runLength(text, at);
      const end = codeEnd(at, length);
      if (end < 0) at += length;
      else {
        const code = codeIn(text.slice(at + length, end));
        add((hasPaths && pathToken(code, true)) || { kind: "code", text: code }, end + length);
      }
    } else if (letter === "*" || letter === "_") {
      const length = runLength(text, at);
      add(signOf(text, at, length), at + length);
    } else if (letter === "[" || (letter === "!" && text[at + 1] === "[")) {
      const sign = letter === "[" ? "[" : "![";
      add({ kind: "bracket", text: sign }, at + sign.length);
      brackets.push(tokens.length - 1);
    } else if (letter === "]") closeBracket();
    else if (letter === "<" && beginsAddress(text, at + 1)) {
      if (!readAddress(at + 1, true)) at += 1;
    } else if ((letter === "h" || letter === "H") && beginsAddress(text, at) && !isWord(text[at - 1] ?? "")) {
      const start = at;
      if (!readAddress(at, false)) at = Math.max(start + 1, bareEnd(text, start));
    } else at += 1;
  }
  at = text.length;
  if (at > from) tokens.push({ kind: "text", text: text.slice(from) });
  // What is before a link could turn it, and enough of these characters pass over the isolation of the browser.
  const parts = treeOf(tokens);
  return hasLink ? withoutTurnsIn(parts) : parts;
}

// How many elements the page draws for these parts.
export function elementsOf(parts: readonly Part[]): number {
  return parts.reduce((total, part) => {
    if (part.kind === "text") return total;
    if (part.kind === "code") return total + 1;
    return total + elementsOf(part.parts) + (part.kind === "link" || part.kind === "path" ? 4 : 1);
  }, 0);
}

function withoutTurnsIn(parts: readonly Part[]): readonly Part[] {
  return parts.map((part) => ("text" in part ? { ...part, text: withoutTurns(part.text) } : { ...part, parts: withoutTurnsIn(part.parts) }));
}
