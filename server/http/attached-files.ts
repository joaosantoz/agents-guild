import { type AttachedFile, type AttachedFileRefusal, longestAttachedPdf } from "../../contract/attached-files.ts";
import type { FileOpened, FileSaved, ImageDeleted, Images } from "../core/team/images.ts";
import { failure, failures } from "./answers.ts";
import { served } from "./files.ts";
import { deletionIn, imageId } from "./images.ts";
import type { Answer, Route } from "./routes.ts";

const refusal = (status: number, code: AttachedFileRefusal, message: string) => failure(status, code, message);

const invalidId = refusal(400, "invalid_file_id", "This isn't the identifier of a file.");
const tooLarge = refusal(413, "attached_file_too_large", "A text can have up to 1 MB, and a PDF up to 10 MB.");
const notFound = refusal(404, "attached_file_not_found", "This file doesn't exist.");
const deleted = refusal(410, "attached_file_deleted", "This file was deleted.");

const notSaved: Readonly<Record<Exclude<FileSaved["kind"], "saved">, Answer>> = {
  empty: refusal(415, "attached_file_empty", "This file is empty."),
  tooLarge,
  otherEncoding: refusal(415, "attached_file_encoding", "This text isn't in UTF-8. Save it in UTF-8 and add it again."),
  isImage: refusal(415, "attached_file_is_image", "This file is an image. Add it as an image."),
  notAccepted: refusal(415, "attached_file_kind", "A file is a text or a PDF. Programs, archives and other files aren't accepted."),
  wrongName: refusal(400, "invalid_file_name", "This file has no name that can be shown."),
  idInUse: refusal(409, "file_id_in_use", "Another file has this identifier. Nothing was saved."),
  deleted,
  notSaved: refusal(503, "attached_file_not_saved", "The file couldn't be saved on this computer. Try again."),
};

const notOpened: Readonly<Record<Exclude<FileOpened["kind"], "file">, Answer>> = {
  notFound,
  deleted,
  notHere: refusal(404, "attached_file_not_here", "This file isn't on this computer."),
  unreadable: refusal(503, "attached_file_unreadable", "This file can't be read."),
  busy: refusal(503, "attached_file_unreadable", "Other files are still being read. Try again."),
};

const afterDeletion: Readonly<Record<ImageDeleted["kind"], Answer>> = {
  deleted: { status: 204 },
  notFound,
  inMessage: refusal(409, "attached_file_in_message", "A message has this file, so it wasn't deleted."),
  notDeleted: refusal(503, "attached_file_not_deleted", "This file couldn't be deleted. Try again."),
};

export function attachedFileRoutes(images: Pick<Images, "saveFile" | "openFile" | "delete" | "deleteIfUnsent">): readonly Route[] {
  const pattern = "/api/team/files/:id";
  return [
    {
      method: "POST",
      pattern,
      bytes: { longest: longestAttachedPdf, tooLarge },
      answer: async ({ parameters: { id = "" }, query, body }) => {
        if (!imageId.test(id) || !Buffer.isBuffer(body)) return invalidId;
        const result = await images.saveFile(id, query.get("name") ?? "", body);
        if (result.kind !== "saved") return notSaved[result.kind];
        const { type, name, bytes } = result.file;
        return { status: 200, body: { id, type, name, bytes } satisfies AttachedFile };
      },
    },
    {
      method: "GET",
      pattern,
      answer: async ({ parameters: { id = "" } }) => {
        if (!imageId.test(id)) return invalidId;
        const file = await images.openFile(id);
        if (file.kind !== "file") return notOpened[file.kind];
        return served(file.type === "text/plain" ? "text/plain; charset=utf-8" : file.type, file.bytes);
      },
    },
    {
      method: "POST",
      pattern: `${pattern}/delete`,
      answer: async ({ parameters: { id = "" }, body }) => {
        if (!imageId.test(id)) return invalidId;
        const asked = deletionIn(body);
        if (!asked) return failures.invalidBody;
        const { kind } = await (asked.onlyUnsent ? images.deleteIfUnsent(id) : images.delete(id));
        return afterDeletion[kind];
      },
    },
  ];
}
