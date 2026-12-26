import { bytesOf, controls, longestText, problemWithText as problemWithPlainText, withPlainLines } from "../text.ts";

export { bytesOf, longestText } from "../text.ts";

export type HeaderOfText = {
  readonly mark: string;
  readonly from: string;
  readonly quote?: string | null;
  readonly images?: string | null;
};

export const escaped = (text: string): string => text.replaceAll(/<(?=\/?guild)/gi, "&lt;");

export const problemWithText = (text: string): string | null => problemWithPlainText(text, escaped);

export const cleaned = (text: string): string => escaped(withPlainLines(text).replaceAll(controls, ""));

export const textToSend = (text: string, { mark, from, quote, images }: HeaderOfText): string => `<guild id="${mark}" from="${from}">\n${quote ?? ""}${images ?? ""}${cleaned(text)}\n</guild>`;

export const goOnText = "The last turn ended with an error of the model. Go on with the last message that you received.";

export const goOnAfterLimitText = "A usage limit stopped your last turn, which began when work that you left running ended. Go on with that turn.";

function jsonBytesOf(letter: string): number {
  if (letter === '"' || letter === "\\") return 2;
  // Almost every letter stops here, and a page has many.
  if (letter >= " " && letter <= "~") return 1;
  return letter < " " || /^\p{Cs}$/u.test(letter) ? 6 : bytesOf(letter);
}

export function startOf(text: string, bytes: number): string {
  let used = 0;
  let end = 0;
  for (const letter of text) {
    used += jsonBytesOf(letter);
    if (used > bytes) return text.slice(0, end);
    end += letter.length;
  }
  return text;
}

export function withPart(text: string, part: string): string | null {
  if (bytesOf(text) + bytesOf(part) > longestText) return null;
  const start = text.indexOf("\n") + 1;
  return `${text.slice(0, start)}${part}${text.slice(start)}`;
}
