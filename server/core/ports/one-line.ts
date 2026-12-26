const longest = 200;
export const longestLooked = 4000;
const hidden = /\p{Bidi_Control}/gu;
const letters = new Intl.Segmenter("en", { granularity: "grapheme" });

// Only the beginning is looked at, without what breaks the line or changes its direction.
export const flattened = (text: string, spaceFor: (space: string) => string = () => " "): string =>
  text.trimStart().slice(0, longestLooked).toWellFormed().replaceAll(/[\s\p{Cc}]+/gu, spaceFor).replaceAll(hidden, "").trim();

function startOf(text: string, spaceFor: (space: string) => string): string {
  const line = flattened(text, spaceFor);
  let kept = "";
  let count = 0;
  for (const { segment } of letters.segment(line)) {
    count += [...segment].length;
    if (count > longest) break;
    kept += segment;
  }
  return kept.trimEnd();
}

// The beginning of a text, without what breaks the line or changes its direction.
export const inOneLine = (text: string): string => startOf(text, () => " ");

// The same with its line breaks, one for several, so the page can read the format of the text.
export const inLines = (text: string): string => startOf(text, (space) => (/[\r\n]/.test(space) ? "\n" : " "));
