import { controls, problemWithText as problemWithPlainText, withPlainLines } from "../text.ts";

export { bytesOf, longestText } from "../text.ts";

export type HeaderOfText = {
  readonly mark: string;
  readonly from: string;
};

export const escaped = (text: string): string => text.replaceAll(/<(?=\/?guild)/gi, "&lt;");

export const problemWithText = (text: string): string | null => problemWithPlainText(text, escaped);

export const cleaned = (text: string): string => escaped(withPlainLines(text).replaceAll(controls, ""));

export const textToSend = (text: string, { mark, from }: HeaderOfText): string => `<guild id="${mark}" from="${from}">\n${cleaned(text)}\n</guild>`;
