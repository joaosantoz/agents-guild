import type { FileRefusal } from "../../contract/files.ts";

export type Refused = { readonly message: string; readonly canTryAgain: boolean };

const again = (message: string): Refused => ({ message, canTryAgain: true });
const final = (message: string): Refused => ({ message, canTryAgain: false });

export const noConnection = final("No connection. The file can't be opened now.");
export const damaged = final("This picture is damaged, or isn't complete.");

const refusals: Readonly<Record<FileRefusal, (bot: string) => Refused>> = {
  bot_not_found: (bot) => final(`The folder of ${bot} isn't there anymore.`),
  invalid_path: () => final("This isn't the path of a file."),
  file_not_in_folder: (bot) => final(`This file isn't in the folder of ${bot}, so it can't be opened here.`),
  file_not_in_folders: () => final("This file isn't in a folder that can be opened here."),
  folder_of_removed_bot: () => final("This file is in the folder of a removed bot, so it can't be opened here."),
  file_of_app: () => final("This is a file of the app itself, so it can't be opened here."),
  file_kind_closed: () => final("This kind of file isn't opened here, because it can have a secret."),
  file_not_found: (bot) => final(`The folder of ${bot} has no file with this name.`),
  not_a_file: () => final("This is a folder, or something else that can't be shown."),
  file_too_large: () => final("This file is too large to open here. A text can have up to 1 MB, and a picture up to 10 MB."),
  file_not_shown: () => final("This isn't a text or a picture that can be shown here."),
  picture_damaged: () => damaged,
  picture_too_many_points: () => final("This picture has too many points to open here."),
  file_unreadable: () => final("This file can't be read."),
  file_changed: () => again("The file changed while it was being opened."),
  folder_gone: (bot) => final(`The folder of ${bot} isn't there anymore.`),
  files_busy: () => again("Other files are being opened now."),
};

const isKnown = (code: string): code is FileRefusal => Object.hasOwn(refusals, code);

export const refusedBy = (code: string, bot: string): Refused => (isKnown(code) ? refusals[code] : refusals.file_unreadable)(bot);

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
