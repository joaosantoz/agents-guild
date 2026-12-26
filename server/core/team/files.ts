import type { FileProblem, Files } from "../ports/files.ts";
import { isInside } from "../ports/folders.ts";
import type { Store } from "../ports/store.ts";
import { type PictureSize, pictureSizeOf, type PictureType } from "./picture-size.ts";

export type OpenedFile =
  | { readonly kind: "picture"; readonly type: PictureType; readonly size: PictureSize; readonly bytes: Uint8Array }
  | { readonly kind: "text"; readonly bytes: Uint8Array }
  | { readonly kind: FileProblem | "botNotFound" | "invalidPath" | "notShown" | "pictureDamaged" | "tooManyPoints" };

export type OpenFile = (bot: number, path: string) => Promise<OpenedFile>;

export const longestPicture = 10 * 1024 * 1024;
export const longestText = 1024 * 1024;
// A picture this large takes 200 MB in the page.
export const mostPoints = 50_000_000;
const longestPath = 4096;

const startsWith = (bytes: Uint8Array, expected: readonly number[], from = 0) => expected.every((byte, index) => bytes[from + index] === byte);
const lettersOf = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0));

const pictures: readonly { readonly type: PictureType; readonly matches: (bytes: Uint8Array) => boolean }[] = [
  { type: "image/png", matches: (bytes) => startsWith(bytes, [0x89, ...lettersOf("PNG\r\n"), 0x1a, 0x0a]) },
  { type: "image/jpeg", matches: (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]) },
  { type: "image/gif", matches: (bytes) => startsWith(bytes, lettersOf("GIF87a")) || startsWith(bytes, lettersOf("GIF89a")) },
  { type: "image/webp", matches: (bytes) => startsWith(bytes, lettersOf("RIFF")) && startsWith(bytes, lettersOf("WEBP"), 8) },
];

const pictureTypeOf = (bytes: Uint8Array): PictureType | null => pictures.find(({ matches }) => matches(bytes))?.type ?? null;

function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function placeOf(folder: string, path: string): { readonly path: string } | "invalidPath" | "notInFolder" {
  if (path === "" || path.includes("\0") || new TextEncoder().encode(path).length > longestPath) return "invalidPath";
  if (path.split("/").includes("..")) return "notInFolder";
  const whole = path.startsWith("/") ? path : `${folder}/${path}`;
  return isInside(whole, folder) ? { path: whole } : "notInFolder";
}

function pictureOf(type: PictureType, bytes: Uint8Array): Extract<OpenedFile, { kind: "picture" }> | { readonly kind: "pictureDamaged" | "tooManyPoints" } {
  const size = pictureSizeOf(type, bytes);
  if (!size) return { kind: "pictureDamaged" };
  return size.width * size.height > mostPoints ? { kind: "tooManyPoints" } : { kind: "picture", type, size, bytes };
}

// Only the bytes say if it is a picture.
export function pictureIn(bytes: Uint8Array): Extract<OpenedFile, { kind: "picture" }> | { readonly kind: "notShown" | "pictureDamaged" | "tooManyPoints" } {
  const type = pictureTypeOf(bytes);
  return type ? pictureOf(type, bytes) : { kind: "notShown" };
}

export function createOpenFile({ store, files }: { readonly store: Pick<Store, "folderOf">; readonly files: Files }): OpenFile {
  return async (bot, path) => {
    const folder = store.folderOf(bot);
    if (folder === null) return { kind: "botNotFound" };
    const place = placeOf(folder, path);
    if (typeof place === "string") return { kind: place };
    const file = await files.read(folder, place.path, (start) => (pictureTypeOf(start) ? longestPicture : longestText));
    if (file.kind !== "read") return file;
    const { bytes } = file;
    const type = pictureTypeOf(bytes);
    if (type) return pictureOf(type, bytes);
    return isText(bytes) ? { kind: "text", bytes } : { kind: "notShown" };
  };
}
