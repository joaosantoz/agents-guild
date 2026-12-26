import { type AttachedType, fileEndings } from "../ports/images.ts";
import { isText, longestPicture, longestText, pictureIn } from "./files.ts";

export type AttachedContent = { readonly kind: "file"; readonly type: AttachedType } | { readonly kind: "empty" | "tooLarge" | "otherEncoding" | "isImage" | "notAccepted" };

export const longestName = 120;
const longestPdf = longestPicture;
const pdfStart = [0x25, 0x50, 0x44, 0x46, 0x2d];
// The marks of UTF-16, which begins every text of some programs.
const otherStarts = [[0xff, 0xfe], [0xfe, 0xff]];

const startsWith = (bytes: Uint8Array, start: readonly number[]) => start.every((byte, index) => bytes[index] === byte);
const isControl = (byte: number) => (byte < 0x20 && ![0x09, 0x0a, 0x0c, 0x0d].includes(byte)) || byte === 0x7f;
const isOtherEncoding = (bytes: Uint8Array) => otherStarts.some((start) => startsWith(bytes, start)) || !bytes.some(isControl);

// Only the bytes say what it is. The name doesn't count.
export function attachedContentOf(bytes: Uint8Array): AttachedContent {
  if (bytes.length === 0) return { kind: "empty" };
  // A text can begin with the letters of a GIF.
  if (pictureIn(bytes).kind !== "notShown" && !isText(bytes)) return { kind: "isImage" };
  if (startsWith(bytes, pdfStart)) return bytes.length > longestPdf ? { kind: "tooLarge" } : { kind: "file", type: "application/pdf" };
  if (isText(bytes)) return bytes.length > longestText ? { kind: "tooLarge" } : { kind: "file", type: "text/plain" };
  return { kind: isOtherEncoding(bytes) ? "otherEncoding" : "notAccepted" };
}

const endingIn = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

export function endingOfFile(type: AttachedType, name: string): string {
  if (type === "application/pdf") return "pdf";
  const ending = endingIn(name);
  return fileEndings.includes(ending) && ending !== "pdf" ? ending : "txt";
}

function shortened(name: string): string {
  const letters = Array.from(name);
  if (letters.length <= longestName) return name;
  const ending = endingIn(name);
  const end = fileEndings.includes(ending) ? `.${ending}` : "";
  return `${letters.slice(0, longestName - end.length - 1).join("")}…${end}`;
}

// The two joiners stay, because an emoji or a word can need them.
const hidden = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const showsNothing = /^[.\p{Z}\p{Default_Ignorable_Code_Point}]*$/u;

// The last part of a path, without the characters that hide or turn the text. Null if nothing is left to see.
export function fileNameOf(given: string): string | null {
  const name = (given.toWellFormed().split(/[/\\]/).at(-1) ?? "").replaceAll(hidden, "").trim();
  return showsNothing.test(name) ? null : shortened(name);
}
