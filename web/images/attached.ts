import { type AttachedFile, type AttachedFileRefusal, longestAttachedPdf, type NewFile } from "../../contract/attached-files.ts";
import { type ImageRefusal, longestImageBytes, mostImages, type SavedImage } from "../../contract/images.ts";
import { textEndingOf, textEndings } from "./piece.ts";

// `wasNamed` is true after a request to send named the image. The message can be saved without an answer, so the image stays with it.
type OfDraft = { readonly wasNamed?: true };
export type DraftImage = SavedImage & OfDraft;
export type DraftFile = AttachedFile & OfDraft;
export type DraftPiece = DraftImage | DraftFile;
// `saved` is null while the server saves it, and `blob` is null after a reload.
export type Attached = { readonly id: string; readonly name: string | null; readonly isFile: boolean; readonly blob: Blob | null; readonly saved: DraftPiece | null };
export type Given = { readonly name: string | null; readonly blob: Blob; readonly isFolder?: true };
export type Refused = "kind" | "imageSize" | "points" | "damaged" | "notText" | "notPdf" | "encoding" | "empty" | "textSize" | "pdfSize" | "folder" | "notSaved" | "noAnswer" | "noConnection";
export type SaveAnswer = { readonly kind: "saved"; readonly saved: SavedImage | AttachedFile } | { readonly kind: "refused"; readonly because: Refused };
export type SavePiece = (id: string, file: Given & { readonly isFile: boolean }) => Promise<SaveAnswer>;
export type NotAdded = { readonly text: string; readonly each: readonly string[] };

const imageTypes: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const fileTypes: readonly string[] = ["text/plain", "application/pdf"];
// What the choice of the system offers. The server looks at the bytes, so this list isn't a rule.
export const offeredTypes = [...imageTypes, "text/*", "application/pdf", ...textEndings.map((ending) => `.${ending}`)].join(",");

const reasons: Readonly<Record<Refused, string>> = {
  kind: "A message takes images, texts such as .md, .txt, .csv and code, and PDF.",
  imageSize: "An image can have up to 10 MB.",
  points: "It has more than 50 million points.",
  damaged: "It can't be read as an image.",
  notText: "It isn't a text.",
  notPdf: "It isn't a PDF.",
  encoding: "Its text isn't in UTF-8.",
  empty: "It is empty.",
  textSize: "A text can have up to 1 MB.",
  pdfSize: "A PDF can have up to 10 MB.",
  folder: "It is a folder.",
  notSaved: "It couldn't be saved on this computer.",
  noAnswer: "The server didn't answer.",
  noConnection: "There is no connection.",
};

export const isImageType = (type: string): boolean => imageTypes.includes(type);
export const isFileOf = (piece: SavedImage | AttachedFile): piece is AttachedFile => !("width" in piece);

const isPdf = ({ name, blob }: Given): boolean => blob.type === "application/pdf" || /\.pdf$/i.test(name ?? "");
const wrongKind = ({ name }: Given): Refused => {
  if (/\.pdf$/i.test(name ?? "")) return "notPdf";
  return textEndingOf(name ?? "") ? "notText" : "kind";
};

const imageRefusals: Partial<Readonly<Record<ImageRefusal, Refused>>> = { image_too_large: "imageSize", image_too_many_points: "points", image_damaged: "damaged", not_an_image: "kind" };
const fileRefusals: Partial<Readonly<Record<AttachedFileRefusal, Refused>>> = { attached_file_empty: "empty", attached_file_encoding: "encoding" };

export function refusedFor(code: string, given: Given): Refused {
  if (code === "attached_file_too_large") return isPdf(given) ? "pdfSize" : "textSize";
  if (code === "attached_file_kind") return wrongKind(given);
  const known = { ...imageRefusals, ...fileRefusals };
  return (Object.hasOwn(known, code) ? known[code as keyof typeof known] : undefined) ?? "notSaved";
}

type Refusal = { readonly name: string | null; readonly because: Refused };

const nothingRefused: NotAdded = { text: "", each: [] };

export function notAddedText(refused: readonly Refusal[], hasTooMany: boolean): NotAdded {
  const [first] = refused;
  const sixth = hasTooMany ? `Only ${mostImages} files fit in one message, so the others weren't added.` : "";
  if (!first) return { text: sixth, each: [] };
  const isOne = refused.length === 1;
  const text = isOne ? `${first.name ?? "The image"} wasn't added. ${reasons[first.because]}` : `${refused.length} files weren't added.`;
  return { text: [text, sixth].filter(Boolean).join(" "), each: isOne ? [] : refused.map(({ name, because }) => `${name ?? "An image"}: ${reasons[because]}`) };
}

type Tools = {
  readonly first: readonly DraftPiece[];
  readonly newId: () => string;
  readonly isConnected: () => boolean;
  readonly save: SavePiece;
  readonly remove: (id: string, isFile: boolean) => void;
  // `hasChanged` is false when only what is on the screen changed, and not the draft.
  readonly show: (images: readonly Attached[], problem: NotAdded, hasChanged: boolean) => void;
};

export const keptPiece = (saved: DraftPiece): Attached => ({ id: saved.id, name: isFileOf(saved) ? saved.name : null, isFile: isFileOf(saved), blob: null, saved });

export function createAttached({ first, newId, isConnected, save, remove, show }: Tools) {
  let images: readonly Attached[] = first.map(keptPiece);
  let refused: readonly Refusal[] = [];
  let hasTooMany = false;

  const tell = (hasChanged: boolean) => show(images, refused.length || hasTooMany ? notAddedText(refused, hasTooMany) : nothingRefused, hasChanged);

  const refusedBefore = (given: Given): Refused | null => {
    const { blob, isFolder } = given;
    if (isFolder) return "folder";
    if (!isConnected()) return "noConnection";
    if (blob.size === 0) return "empty";
    if (isImageType(blob.type)) return blob.size > longestImageBytes ? "imageSize" : null;
    if (blob.size <= longestAttachedPdf) return null;
    if (isPdf(given)) return "pdfSize";
    return blob.type.startsWith("text/") || textEndingOf(given.name ?? "") ? "textSize" : "kind";
  };

  async function send(id: string, given: Given & { readonly isFile: boolean }): Promise<void> {
    const answer = await save(id, given);
    const isWanted = images.some((one) => one.id === id);
    if (answer.kind === "saved") {
      const isFile = isFileOf(answer.saved);
      if (!isWanted) return remove(id, isFile);
      images = images.map((one) => (one.id === id ? { ...one, isFile, saved: answer.saved } : one));
      return tell(true);
    }
    if (!isWanted) return;
    images = images.filter((one) => one.id !== id);
    refused = [...refused, { name: given.name, because: answer.because }];
    tell(false);
  }

  return {
    // Says how many are on their way.
    add: (files: readonly Given[]): number => {
      if (!files.length) return 0;
      if (images.every(({ saved }) => saved)) refused = [];
      const looked = files.map((file) => ({ file, because: refusedBefore(file) }));
      const good = looked.flatMap(({ file, because }) => (because ? [] : [file]));
      const taken = good.slice(0, Math.max(0, mostImages - images.length)).map((file) => ({ id: newId(), file: { ...file, isFile: !isImageType(file.blob.type) } }));
      refused = [...refused, ...looked.flatMap(({ file: { name }, because }) => (because ? [{ name, because }] : []))];
      hasTooMany = taken.length < good.length;
      images = [...images, ...taken.map(({ id, file: { name, isFile, blob } }) => ({ id, name, isFile, blob, saved: null }))];
      tell(false);
      taken.forEach(({ id, file }) => void send(id, file));
      return taken.length;
    },
    remove: (id: string): void => {
      const gone = images.find((one) => one.id === id);
      images = images.filter((one) => one !== gone);
      hasTooMany = false;
      tell(true);
      if (gone?.saved && !gone.saved.wasNamed) remove(id, gone.isFile);
    },
    // Before a request that names them.
    name: (): void => {
      refused = [];
      hasTooMany = false;
      images = images.map((one) => (one.saved ? { ...one, saved: { ...one.saved, wasNamed: true } } : one));
      tell(true);
    },
    // The message has them now.
    forget: (ids: readonly string[]): void => {
      images = images.filter(({ id }) => !ids.includes(id));
      tell(true);
    },
  };
}

export const savedOf = (images: readonly Attached[]): readonly DraftPiece[] => images.flatMap(({ saved }) => (saved ? [saved] : []));

// The part of a request that names what goes with the message. The files say their places, and the images take the others.
export function namedIn(pieces: readonly DraftPiece[]): { readonly images?: readonly string[]; readonly files?: readonly NewFile[] } {
  const images = pieces.filter((piece) => !isFileOf(piece)).map(({ id }) => id);
  const files = pieces.flatMap((piece, index) => (isFileOf(piece) ? [{ id: piece.id, position: index + 1 }] : []));
  return { ...(images.length && { images }), ...(files.length && { files }) };
}

const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

// What the browser kept can be of another version, or broken.
export function draftImagesIn(value: unknown): readonly DraftPiece[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, mostImages).flatMap((one): readonly DraftPiece[] => {
    const { id, type, name, width, height, bytes, wasNamed } = one ?? {};
    if (typeof id !== "string" || !isSize(bytes)) return [];
    const mark = { ...(wasNamed === true && { wasNamed }) };
    if (fileTypes.includes(type)) return typeof name === "string" ? [{ id, type, name, bytes, ...mark }] : [];
    return imageTypes.includes(type) && [width, height].every(isSize) ? [{ id, type, width, height, bytes, ...mark }] : [];
  });
}
