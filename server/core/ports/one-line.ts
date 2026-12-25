const longest = 200;
export const longestLooked = 4000;
const hidden = /\p{Bidi_Control}/gu;
const letters = new Intl.Segmenter("en", { granularity: "grapheme" });

// The beginning of a text, without what breaks the line or changes its direction.
export function inOneLine(text: string): string {
  const line = text.trimStart().slice(0, longestLooked).toWellFormed().replaceAll(/[\s\p{Cc}]+/gu, " ").replaceAll(hidden, "").trim();
  let kept = "";
  let count = 0;
  for (const { segment } of letters.segment(line)) {
    count += [...segment].length;
    if (count > longest) break;
    kept += segment;
  }
  return kept.trimEnd();
}
