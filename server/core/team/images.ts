import type { FileProblem } from "../ports/files.ts";
import type { AttachedFile, AttachedRow, AttachedSpace, AttachedType, Image, ImageFiles, ImageOwner, ImageRow, ImageStore } from "../ports/images.ts";
import { type AttachedContent, attachedContentOf, endingOfFile, fileNameOf } from "./attached-files.ts";
import { type Picture, pictureIn } from "./files.ts";

export type ImageSaved = { readonly kind: "saved"; readonly image: Image } | { readonly kind: "notShown" | "pictureDamaged" | "tooManyPoints" | "idInUse" | "deleted" | "notSaved" };
export type ImageOpened = Picture | { readonly kind: "notFound" | "deleted" | "notHere" | "unreadable" | "busy" };
export type FileSaved = { readonly kind: "saved"; readonly file: AttachedFile } | { readonly kind: Exclude<AttachedContent["kind"], "file"> | "wrongName" | "idInUse" | "deleted" | "notSaved" };
export type FileOpened = { readonly kind: "file"; readonly type: AttachedType; readonly bytes: Uint8Array } | { readonly kind: "notFound" | "deleted" | "notHere" | "unreadable" | "busy" };
export type ImageDeleted = { readonly kind: "deleted" | "notFound" | "inMessage" | "notDeleted" };

export type Images = {
  readonly start: () => Promise<void>;
  // Gives each bot its own copy of the images that an earlier version shared with it. It can take long, so the server doesn't wait for it.
  readonly separate: () => Promise<void>;
  readonly save: (id: string, bytes: Uint8Array) => Promise<ImageSaved>;
  readonly open: (id: string) => Promise<ImageOpened>;
  // The files that aren't images. They are deleted and counted with the images.
  readonly saveFile: (id: string, name: string, bytes: Uint8Array) => Promise<FileSaved>;
  readonly openFile: (id: string) => Promise<FileOpened>;
  readonly delete: (id: string) => Promise<ImageDeleted>;
  // For an image taken out of a draft. Another tab can have sent the same draft.
  readonly deleteIfUnsent: (id: string) => Promise<ImageDeleted>;
  readonly spaceOf: (owner: ImageOwner) => AttachedSpace;
  // Removes the files of the images that were deleted with a bot or a room. What fails is tried again at the next start.
  readonly clean: () => Promise<void>;
};

export type ImagesOptions = {
  readonly store: ImageStore;
  readonly files: ImageFiles;
  readonly now: () => number;
  readonly onError: (error: unknown) => void;
};

function problemOf(kind: FileProblem): "notHere" | "busy" | "unreadable" {
  if (kind === "notFound" || kind === "folderGone") return "notHere";
  return kind === "busy" ? "busy" : "unreadable";
}

const nameOf = (one: Image | AttachedFile): string | null => ("name" in one ? one.name : null);

export function createImages({ store, files, now, onError }: ImagesOptions): Images {
  const turns = new Map<string, Promise<unknown>>();

  // The page can repeat a request whose answer was lost while the first one is still being saved.
  async function inTurn<Value>(id: string, work: () => Promise<Value>): Promise<Value> {
    const turn = (turns.get(id) ?? Promise.resolve()).then(work, work);
    turns.set(id, turn);
    try {
      return await turn;
    } finally {
      if (turns.get(id) === turn) turns.delete(id);
    }
  }

  async function write(id: string, bytes: Uint8Array, addLine: () => void): Promise<void> {
    try {
      await files.writeUnfinished(id, bytes);
      addLine();
    } catch (error) {
      await files.removeUnfinished(id).catch(onError);
      throw error;
    }
    await files.finish(id);
  }

  async function keep(added: Image | AttachedFile, bytes: Uint8Array): Promise<"saved" | "deleted" | "idInUse" | "notSaved"> {
    const { id } = added;
    const sha256 = files.sha256Of(bytes);
    const row = store.image(id);
    if (row?.isDeleted) return "deleted";
    if (row && (row.sha256 !== sha256 || nameOf(row) !== nameOf(added))) return "idInUse";
    try {
      if (!row) await write(id, bytes, () => store.add(added, sha256, now()));
      if (row && !(await files.has(id))) await write(id, bytes, () => undefined);
      return "saved";
    } catch (error) {
      onError(error);
      return "notSaved";
    }
  }

  async function saveInTurn(id: string, bytes: Uint8Array): Promise<ImageSaved> {
    const picture = pictureIn(bytes);
    if (picture.kind !== "picture") return picture;
    const image: Image = { id, type: picture.type, ...picture.size, bytes: bytes.length };
    const kind = await keep(image, bytes);
    return kind === "saved" ? { kind, image } : { kind };
  }

  async function saveFileInTurn(id: string, given: string, bytes: Uint8Array): Promise<FileSaved> {
    const content = attachedContentOf(bytes);
    if (content.kind !== "file") return content;
    const name = fileNameOf(given);
    if (name === null) return { kind: "wrongName" };
    const file: AttachedFile = { id, type: content.type, name, ending: endingOfFile(content.type, name), bytes: bytes.length };
    const kind = await keep(file, bytes);
    return kind === "saved" ? { kind, file } : { kind };
  }

  async function bytesOf(id: string, row: ImageRow | AttachedRow): Promise<{ readonly kind: "read"; readonly bytes: Uint8Array } | { readonly kind: "deleted" | ReturnType<typeof problemOf> }> {
    if (row.isDeleted) return { kind: "deleted" };
    const file = await files.read(id);
    return file.kind === "read" ? file : { kind: problemOf(file.kind) };
  }

  async function openInTurn(id: string): Promise<ImageOpened> {
    const row = store.image(id);
    if (!row || "name" in row) return { kind: "notFound" };
    const file = await bytesOf(id, row);
    if (file.kind !== "read") return file;
    const picture = pictureIn(file.bytes);
    return picture.kind === "picture" ? picture : { kind: "unreadable" };
  }

  async function openFileInTurn(id: string): Promise<FileOpened> {
    const row = store.image(id);
    if (!row || !("name" in row)) return { kind: "notFound" };
    const file = await bytesOf(id, row);
    if (file.kind !== "read") return file;
    const content = attachedContentOf(file.bytes);
    return content.kind === "file" && content.type === row.type ? { ...content, bytes: file.bytes } : { kind: "unreadable" };
  }

  async function deleteInTurn(id: string, mark: (id: string) => boolean): Promise<ImageDeleted> {
    const row = store.image(id);
    if (!row) return { kind: "notFound" };
    if (!row.isDeleted && !mark(id)) return { kind: "inMessage" };
    try {
      await files.remove(id);
      return { kind: "deleted" };
    } catch (error) {
      onError(error);
      return { kind: "notDeleted" };
    }
  }

  function markAnyway(id: string): boolean {
    store.markDeleted(id, now());
    return true;
  }

  const none = (error: unknown): readonly string[] => {
    onError(error);
    return [];
  };

  async function settle(id: string): Promise<void> {
    const row = store.image(id);
    const file = row && !row.isDeleted ? await files.readUnfinished(id) : null;
    const isWhole = file?.kind === "read" && files.sha256Of(file.bytes) === row?.sha256;
    await (isWhole ? files.finish(id) : files.removeUnfinished(id));
  }

  async function removeDeleted(): Promise<void> {
    const deleted = (await files.finished()).filter((id) => store.image(id)?.isDeleted);
    for (const id of deleted) await inTurn(id, () => files.remove(id)).catch(onError);
  }

  const clean = () => removeDeleted().catch(onError);

  async function separateAll(): Promise<void> {
    // A disk without space refuses them all, so one line in the log is enough.
    const failures: unknown[] = [];
    for (const image of await files.sharedWithBots()) await inTurn(image.id, () => files.separate(image)).catch((error: unknown) => failures.push(error));
    if (failures.length) onError(failures[0]);
  }

  return {
    // A finished file without a line stays: the database can be an older copy, and the user can go back to the newer one.
    start: async () => {
      for (const id of await files.unfinished().catch(none)) await settle(id).catch(onError);
      await clean();
      await files.removeUnfinishedOfBots().catch(onError);
    },
    separate: () => separateAll().catch(onError),
    clean,
    spaceOf: store.spaceOf,
    save: (id, bytes) => inTurn(id, () => saveInTurn(id, bytes)),
    open: (id) => inTurn(id, () => openInTurn(id)),
    saveFile: (id, name, bytes) => inTurn(id, () => saveFileInTurn(id, name, bytes)),
    openFile: (id) => inTurn(id, () => openFileInTurn(id)),
    delete: (id) => inTurn(id, () => deleteInTurn(id, markAnyway)),
    deleteIfUnsent: (id) => inTurn(id, () => deleteInTurn(id, (unsent) => store.markDeletedIfUnsent(unsent, now()))),
  };
}
