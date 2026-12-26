import type { FileProblem, Files } from "../ports/files.ts";
import { isInside } from "../ports/folders.ts";
import type { Store } from "../ports/store.ts";
import { type ClosedFile, closedFileOf } from "./closed-files.ts";
import { type PictureSize, pictureSizeOf, type PictureType } from "./picture-size.ts";

export type Picture = { readonly kind: "picture"; readonly type: PictureType; readonly size: PictureSize; readonly bytes: Uint8Array };
type Content =
  | Picture
  | { readonly kind: "text"; readonly bytes: Uint8Array };
type Refusal = { readonly kind: FileProblem | ClosedFile | "botNotFound" | "invalidPath" | "notInFolders" | "folderOfRemovedBot" | "notShown" | "pictureDamaged" | "tooManyPoints" };

// The real path, and the bot that has the folder. Without a bot, the folder is one of the configuration.
export type OpenedFile = (Content & { readonly path: string; readonly bot: number | null }) | Refusal;

// "own" is only the folder of the bot that wrote the path. "all" has also the ones of the other bots of its project and the ones of the configuration.
export type SearchedFolders = "own" | "all";
export type OpenFile = (bot: number, path: string, folders: SearchedFolders) => Promise<OpenedFile>;

// The user can write a folder by a path with links.
export type OpenFolder = { readonly written: string; readonly real: string };

export type OpenFileOptions = {
  readonly store: Pick<Store, "folderOf" | "foldersBeside">;
  readonly files: Files;
  readonly openFolders: readonly OpenFolder[];
  readonly foldersOfApp: readonly string[];
};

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

export function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

type Folder = { readonly bot: number | null; readonly folder: string; readonly isRemoved: boolean };
type Place = { readonly path: string; readonly bot: number | null; readonly folder: string };

function placeIn(own: Folder, others: readonly Folder[], openFolders: readonly OpenFolder[], path: string): Place | Refusal["kind"] {
  if (path === "" || path.includes("\0") || new TextEncoder().encode(path).length > longestPath) return "invalidPath";
  if (path.split("/").includes("..")) return "notInFolder";
  const whole = path.startsWith("/") ? path : `${own.folder}/${path}`;
  const ofBot = [own, ...others].find(({ folder }) => isInside(whole, folder));
  if (ofBot && !ofBot.isRemoved) return { path: whole, bot: ofBot.bot, folder: ofBot.folder };
  const listed = openFolders.flatMap(({ written, real }) => [written, real].filter((folder) => isInside(whole, folder)).map((folder) => ({ path: `${real}${whole.slice(folder.length)}`, bot: null, folder: real })))[0];
  return listed ?? (ofBot ? "folderOfRemovedBot" : "notInFolders");
}

function pictureOf(type: PictureType, bytes: Uint8Array): Picture | { readonly kind: "pictureDamaged" | "tooManyPoints" } {
  const size = pictureSizeOf(type, bytes);
  if (!size) return { kind: "pictureDamaged" };
  return size.width * size.height > mostPoints ? { kind: "tooManyPoints" } : { kind: "picture", type, size, bytes };
}

// Only the bytes say if it is a picture.
export function pictureIn(bytes: Uint8Array): Picture | { readonly kind: "notShown" | "pictureDamaged" | "tooManyPoints" } {
  const type = pictureTypeOf(bytes);
  return type ? pictureOf(type, bytes) : { kind: "notShown" };
}

function contentOf(bytes: Uint8Array): Content | Refusal {
  const picture = pictureIn(bytes);
  return picture.kind === "notShown" && isText(bytes) ? { kind: "text", bytes } : picture;
}

export function createOpenFile({ store, files, openFolders, foldersOfApp }: OpenFileOptions): OpenFile {
  return async (bot, path, folders) => {
    const ownFolder = store.folderOf(bot);
    if (ownFolder === null) return { kind: "botNotFound" };
    // Its messages stay after it is removed, and so do the files that they name.
    const own = { bot, folder: ownFolder, isRemoved: false };
    const place = folders === "own" ? placeIn(own, [], [], path) : placeIn(own, store.foldersBeside(bot), openFolders, path);
    if (typeof place === "string") return { kind: folders === "own" && place === "notInFolders" ? "notInFolder" : place };
    const closed = closedFileOf(place.folder, place.path, foldersOfApp);
    if (closed) return { kind: closed };
    const file = await files.read(place.folder, place.path, (start) => (pictureTypeOf(start) ? longestPicture : longestText), (real) => closedFileOf(place.folder, real, foldersOfApp));
    if (file.kind !== "read") return file;
    const content = contentOf(file.bytes);
    return "bytes" in content ? { ...content, path: file.path, bot: place.bot } : content;
  };
}
