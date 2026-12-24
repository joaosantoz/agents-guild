import { bytesOf, controls, problemWithText as problemWithPlainText, withPlainLines } from "../text.ts";

export { bytesOf, longestText } from "../text.ts";

export type HeaderOfText = {
  readonly mark: string;
  readonly from: string;
};

export const escaped = (text: string): string => text.replaceAll(/<(?=\/?guild)/gi, "&lt;");

export const problemWithText = (text: string): string | null => problemWithPlainText(text, escaped);

export const cleaned = (text: string): string => escaped(withPlainLines(text).replaceAll(controls, ""));

export const textToSend = (text: string, { mark, from }: HeaderOfText): string => `<guild id="${mark}" from="${from}">\n${cleaned(text)}\n</guild>`;

export const goOnText = "Your last turn stopped because of an error of the model. Go on from where it stopped.";

function jsonBytesOf(letter: string): number {
  if (letter === '"' || letter === "\\") return 2;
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
