export const longestText = 100_000;

export type HeaderOfText = {
  readonly mark: string;
  readonly from: string;
};

const controls = /(?![\t\n])\p{Cc}/gu;

export const withPlainLines = (text: string): string => text.replaceAll("\r\n", "\n");

export const hasControls = (text: string): boolean => withPlainLines(text).search(controls) !== -1;

export const escaped = (text: string): string => text.replaceAll(/<(?=\/?guild)/gi, "&lt;");

export function bytesOf(text: string): number {
  return [...text].reduce((total, letter) => {
    const code = letter.codePointAt(0) ?? 0;
    if (code < 0x80) return total + 1;
    if (code < 0x800) return total + 2;
    return total + (code < 0x10000 ? 3 : 4);
  }, 0);
}

export function problemWithText(text: string): string | null {
  if (text.trim() === "") return "The message is empty.";
  if (hasControls(text)) return "The message has a control character, which a terminal could take for a key. Remove it, or send the path of a file.";
  const bytes = bytesOf(escaped(text));
  return bytes > longestText ? `The message has ${bytes} bytes, and the limit is ${longestText}. Write the content in a file and send its path.` : null;
}

export const cleaned = (text: string): string => escaped(withPlainLines(text).replaceAll(controls, ""));

export const textToSend = (text: string, { mark, from }: HeaderOfText): string => `<guild id="${mark}" from="${from}">\n${cleaned(text)}\n</guild>`;
