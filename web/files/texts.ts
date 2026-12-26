import type { FileRefusal, OutsideRefusal } from "../../contract/files.ts";
import type { FilePlace } from "./requests.ts";

export type Refused = { readonly message: string; readonly canTryAgain: boolean };

const again = (message: string): Refused => ({ message, canTryAgain: true });
const final = (message: string): Refused => ({ message, canTryAgain: false });

export const noConnection = final("No connection. The file can't be opened now.");
export const damaged = final("This picture is damaged, or isn't complete.");

const notInFolders = final("This file isn't in the folder of a bot of this project, or in a folder of your configuration.");

const hasStepBack = (path: string): boolean => path.split("/").includes("..");

// The server refuses a path with `..` before it looks for the file, and doesn't know `~`, so neither text says that the file isn't there.
const refusedPlace = (path: string): Refused => (hasStepBack(path) ? final("A path with .. isn't opened here.") : notInFolders);

function missingFile(bot: string, path: string): Refused {
  if (path.startsWith("~")) return final("A path that begins with ~ isn't opened here. It has to be the whole path.");
  return final(path.startsWith("/") ? "There is no file at this path." : `The folder of ${bot} has no file with this name.`);
}

const refusals: Readonly<Record<FileRefusal, (bot: string, path: string) => Refused>> = {
  bot_not_found: (bot) => final(`The folder of ${bot} isn't there anymore.`),
  invalid_path: () => final("This isn't the path of a file."),
  file_not_in_folder: (_, path) => refusedPlace(path),
  file_not_in_folders: () => notInFolders,
  folder_of_removed_bot: () => final("This file is in the folder of a removed bot, so it can't be opened here."),
  file_of_app: () => final("This is a file of the app itself, so it can't be opened here."),
  file_kind_closed: () => final("This kind of file isn't opened here, because it can have a secret."),
  file_not_found: missingFile,
  not_a_file: () => final("This is a folder, or something else that can't be shown."),
  file_too_large: () => final("This file is too large to open here. A text can have up to 1 MB, and a picture up to 10 MB."),
  file_not_shown: () => final("This isn't a text or a picture that can be shown here."),
  picture_damaged: () => damaged,
  picture_too_many_points: () => final("This picture has too many points to open here."),
  file_unreadable: () => final("This file can't be read."),
  file_changed: () => again("The file changed while it was being opened."),
  folder_gone: (bot, path) => final(path.startsWith("/") ? "The folder of this file isn't there anymore." : `The folder of ${bot} isn't there anymore.`),
  files_busy: () => again("Other files are being opened now."),
};

// The kinds that only show something, which are the ones of the server.
export const opensOutside = (path: string): boolean => /[^/]*\.(?:html?|svg|png|jpe?g|gif|webp|pdf|txt|md|csv|json|log)$/i.test(path);

const hasEnding = (path: string): boolean => /[^/]\.[^./]+$/.test(path);

const outsideRefusals: Readonly<Record<OutsideRefusal, (path: string) => Refused>> = {
  file_kind_not_opened: (path) => final(hasEnding(path) ? "This kind of file isn't opened outside the app." : "A file without an ending in its name isn't opened outside the app."),
  file_kind_different: () => final("This file isn't what its name says, so it wasn't opened."),
  file_has_own_program: () => final("This file has a program of its own chosen in the system, so it wasn't opened."),
  cannot_open_here: () => final("The server can't open files on this computer."),
  file_not_opened: () => again("The system didn't open this file."),
};

export const notKnownIfOpened = again("It isn't known if the file opened.");

const isOfOutside = (code: string): code is OutsideRefusal => Object.hasOwn(outsideRefusals, code);

const isKnown = (code: string): code is FileRefusal => Object.hasOwn(refusals, code);

export const refusedBy = (code: string, bot: string, path: string): Refused => (isKnown(code) ? refusals[code] : refusals.file_unreadable)(bot, path);

export const outsideRefusedBy = (code: string, bot: string, path: string): Refused => (isOfOutside(code) ? outsideRefusals[code](path) : refusedBy(code, bot, path));

export const notPicture = "This file isn't a picture now.";

// The same size of MB as in the limits of the server.
export const sizeText = ({ width, height, bytes }: { readonly width: number; readonly height: number; readonly bytes: number }): string => `${width} × ${height}, ${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const linesText = (count: number): string => `${count.toLocaleString("en")} ${count === 1 ? "line" : "lines"}`;

export const missingLineText = (count: number, wanted: number): string => `This file has ${linesText(count)}, and the message names line ${wanted}.`;

// The path as the bot wrote it, in two parts.
export function partsOfPath(path: string): { readonly folder: string; readonly name: string } {
  const at = path.lastIndexOf("/");
  return { folder: at === 0 ? "/" : path.slice(0, Math.max(at, 0)), name: path.slice(at + 1) };
}

// Says if a path that the bot wrote can be in its own folder. Without a known folder, a whole path can't.
export function canBeInFolder(path: string, folder: string | null): boolean {
  if (path.startsWith("~") || hasStepBack(path)) return false;
  return !path.startsWith("/") || (folder !== null && path.startsWith(`${folder}/`));
}

export type OtherFolder = { readonly path: string; readonly bot: number | null; readonly owner: string | null };

// Null for a file in the folder of the bot that wrote the message. `owner` is null when the page doesn't have the bot.
export function otherFolderOf({ path, bot }: FilePlace, writer: number, bots: readonly { readonly id: number; readonly name: string }[]): OtherFolder | null {
  if (bot === writer) return null;
  if (bot === null) return { path, bot, owner: "From a folder in your configuration" };
  const name = bots.find(({ id }) => id === bot)?.name;
  return { path, bot, owner: name === undefined ? null : `From the folder of ${name}` };
}
