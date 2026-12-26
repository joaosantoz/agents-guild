import { botHeader, type FileRefusal, type FileType, heightHeader, type OpenFileAnswer, type OutsideRefusal, pathHeader, widthHeader } from "../../contract/files.ts";
import type { OpenedFile, OpenFile, Picture } from "../core/team/files.ts";
import type { OpenedOutside, OpenOutside } from "../core/team/open-outside.ts";
import { failure } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const refusal = (status: number, code: FileRefusal | OutsideRefusal, message: string) => failure(status, code, message);

const refusals: Readonly<Record<Exclude<OpenedFile["kind"] | OpenedOutside["kind"], "picture" | "text" | "opened">, Answer>> = {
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
  kindNotOpened: refusal(415, "file_kind_not_opened", "This kind of file isn't opened outside of the app."),
  kindDifferent: refusal(415, "file_kind_different", "What is in this file isn't what its name says, so it isn't opened."),
  ownProgram: refusal(409, "file_has_own_program", "This file has a program of its own to open it, so it isn't opened from here."),
  cannotOpenHere: refusal(501, "cannot_open_here", "The server runs where it can't open a file on your screen."),
  refused: refusal(503, "file_not_opened", "The system didn't open this file."),
};

const headers = { "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin" };

export const served = (type: FileType, bytes: Uint8Array, more: Readonly<Record<string, string>> = {}): Answer => ({ status: 200, type, headers: { ...headers, ...more }, body: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) });

export const servedPicture = ({ type, bytes, size }: Picture, more: Readonly<Record<string, string>> = {}): Answer => served(type, bytes, { ...more, [widthHeader]: String(size.width), [heightHeader]: String(size.height) });

const isBot = (id: string): boolean => /^[1-9]\d{0,14}$/.test(id);

export function fileRoute(open: OpenFile): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/file",
    answer: async ({ parameters: { id = "" }, query }) => {
      if (!isBot(id)) return refusals.botNotFound;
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

const fieldsOf = (body: unknown): { readonly path?: unknown; readonly folders?: unknown } => (typeof body === "object" && body !== null ? body : {});

export const openFileRoute = (open: OpenOutside): Route => ({
  method: "POST",
  pattern: "/api/team/bots/:id/open-file",
  answer: async ({ parameters: { id = "" }, body }) => {
    if (!isBot(id)) return refusals.botNotFound;
    const { path, folders } = fieldsOf(body);
    const file = await open(Number(id), typeof path === "string" ? path : "", folders === "all" ? "all" : "own");
    return file.kind === "opened" ? { status: 200, body: { path: file.path } satisfies OpenFileAnswer } : refusals[file.kind];
  },
});
