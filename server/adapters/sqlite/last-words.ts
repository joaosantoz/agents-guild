import type { LastWords } from "../../core/ports/works.ts";

const nothing = [null, null] as const;

// In the order of the columns: words, words_text and words_ms.
export function columnsOf(words: LastWords | null): readonly [string | null, string | null, number | null] {
  if (words === null) return [null, ...nothing];
  if (words.kind !== "written") return [words.kind === "nothing" ? "nothing" : "not readable", ...nothing];
  return [words.isCut ? "cut" : "whole", words.text, words.atMilliseconds];
}

export function lastWordsOf({ words, words_text: text, words_ms: atMilliseconds }: Readonly<Record<string, unknown>>): LastWords | null {
  if (typeof words !== "string") return null;
  if (typeof text !== "string") return { kind: words === "nothing" ? "nothing" : "notReadable" };
  return { kind: "written", text, atMilliseconds: Number(atMilliseconds), isCut: words === "cut" };
}
