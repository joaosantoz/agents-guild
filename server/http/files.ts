import { botHeader, type FileRefusal, type FileType, heightHeader, pathHeader, widthHeader } from "../../contract/files.ts";
import type { OpenedFile, OpenFile, Picture } from "../core/team/files.ts";
import { failure } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const refusal = (status: number, code: FileRefusal, message: string) => failure(status, code, message);

const refusals: Readonly<Record<Exclude<OpenedFile["kind"], "picture" | "text">, Answer>> = {
  botNotFound: refusal(404, "bot_not_found", "This bot doesn't exist."),
  invalidPath: refusal(400, "invalid_path", "This isn't the path of a file."),
  notInFolder: refusal(403, "file_not_in_folder", "This file isn't in the folder of the bot."),
  notInFolders: refusal(403, "file_not_in_folders", "This file isn't in the folder of a bot of this project, or in one that the configuration opens."),
  folderOfRemovedBot: refusal(409, "folder_of_removed_bot", "This file is in the folder of a removed bot."),
  fileOfApp: refusal(403, "file_of_app", "The files of the app itself aren't opened."),
  closedKind: refusal(403, "file_kind_closed", "This kind of file isn't opened, because it can have a secret."),
  notFound: refusal(404, "file_not_found", "This file doesn't exist anymore, or it has another path."),
  notAFile: refusal(409, "not_a_file", "This is a folder or something else that isn't a file."),
  tooLarge: refusal(413, "file_too_large", "This file is too large to open here. A picture can have 10 MB, and a text 1 MB."),
  notShown: refusal(415, "file_not_shown", "This file isn't a text or a picture that the page shows."),
  pictureDamaged: refusal(415, "picture_damaged", "This picture is damaged, or isn't complete."),
  tooManyPoints: refusal(413, "picture_too_many_points", "This picture is too large to open here. It can have 50 million points."),
  unreadable: refusal(503, "file_unreadable", "This file can't be read."),
  changed: refusal(409, "file_changed", "This file changed while it was opened. Try again."),
  folderGone: refusal(409, "folder_gone", "The folder of this file isn't in its place anymore."),
  busy: refusal(503, "files_busy", "Other files are still being read. Try again."),
};

const headers = { "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin" };

export const served = (type: FileType, bytes: Uint8Array, more: Readonly<Record<string, string>> = {}): Answer => ({ status: 200, type, headers: { ...headers, ...more }, body: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) });

export const servedPicture = ({ type, bytes, size }: Picture, more: Readonly<Record<string, string>> = {}): Answer => served(type, bytes, { ...more, [widthHeader]: String(size.width), [heightHeader]: String(size.height) });

export function fileRoute(open: OpenFile): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/file",
    answer: async ({ parameters: { id = "" }, query }) => {
      if (!/^[1-9]\d{0,14}$/.test(id)) return refusals.botNotFound;
      // Without the word, only the folder of the bot counts, so a small picture never comes from another one.
      const file = await open(Number(id), query.get("path") ?? "", query.get("folders") === "all" ? "all" : "own");
      if (!("bytes" in file)) return refusals[file.kind];
      // A header takes no letter such as "é".
      const place = { [pathHeader]: encodeURIComponent(file.path), ...(file.bot !== null && { [botHeader]: String(file.bot) }) };
      if (file.kind === "text") return served("text/plain; charset=utf-8", file.bytes, place);
      return servedPicture(file, place);
    },
  };
}
