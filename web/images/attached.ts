import { type ImageRefusal, longestImageBytes, mostImages, type SavedImage } from "../../contract/images.ts";

// `wasNamed` is true after a request to send named the image. The message can be saved without an answer, so the image stays with it.
export type DraftImage = SavedImage & { readonly wasNamed?: true };
// `saved` is null while the server saves the image, and `blob` is null after a reload.
export type Attached = { readonly id: string; readonly blob: Blob | null; readonly saved: DraftImage | null };
export type Given = { readonly name: string | null; readonly blob: Blob };
export type Refused = "type" | "size" | "points" | "damaged" | "notSaved" | "noAnswer" | "noConnection";
export type SaveImage = (id: string, blob: Blob) => Promise<{ readonly kind: "saved"; readonly image: SavedImage } | { readonly kind: "refused"; readonly because: Refused }>;

const types: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const reasons: Readonly<Record<Refused, string>> = {
  type: "An image is a PNG, JPEG, GIF or WebP.",
  size: "An image can have up to 10 MB.",
  points: "It has more than 50 million points.",
  damaged: "It can't be read as an image.",
  notSaved: "It couldn't be saved on this computer.",
  noAnswer: "The server didn't answer.",
  noConnection: "There is no connection.",
};

const refusals: Partial<Readonly<Record<ImageRefusal, Refused>>> = {
  not_an_image: "type",
  image_too_large: "size",
  image_too_many_points: "points",
  image_damaged: "damaged",
};

export const refusedFor = (code: string): Refused => (Object.hasOwn(refusals, code) ? refusals[code as ImageRefusal] : undefined) ?? "notSaved";

type NotAdded = { readonly name: string | null; readonly because: Refused };

export function notAddedText(refused: readonly NotAdded[], hasTooMany: boolean): string {
  const [first] = refused;
  const sixth = hasTooMany ? `Only ${mostImages} images fit in one message, so the others weren't added.` : "";
  if (!first) return sixth;
  const one = `${first.name ?? "The image"} wasn't added. ${reasons[first.because]}`;
  const several = `${refused.length} files weren't added. An image is a PNG, JPEG, GIF or WebP of up to 10 MB.`;
  return [refused.length === 1 ? one : several, sixth].filter(Boolean).join(" ");
}

type Tools = {
  readonly first: readonly DraftImage[];
  readonly newId: () => string;
  readonly isConnected: () => boolean;
  readonly save: SaveImage;
  readonly remove: (id: string) => void;
  // `hasChanged` is false when only what is on the screen changed, and not the draft.
  readonly show: (images: readonly Attached[], problem: string, hasChanged: boolean) => void;
};

export function createAttached({ first, newId, isConnected, save, remove, show }: Tools) {
  let images: readonly Attached[] = first.map((saved) => ({ id: saved.id, blob: null, saved }));
  let refused: readonly NotAdded[] = [];
  let hasTooMany = false;

  const tell = (hasChanged: boolean) => show(images, notAddedText(refused, hasTooMany), hasChanged);

  const refusedBefore = ({ blob }: Given): Refused | null => {
    if (!isConnected()) return "noConnection";
    // A file without a type can be an image: the server looks at its bytes.
    if (blob.type && !types.includes(blob.type)) return "type";
    return blob.size > longestImageBytes ? "size" : null;
  };

  async function send(id: string, { name, blob }: Given): Promise<void> {
    const answer = await save(id, blob);
    const isWanted = images.some((one) => one.id === id);
    if (answer.kind === "saved") {
      if (!isWanted) return remove(id);
      images = images.map((one) => (one.id === id ? { ...one, saved: answer.image } : one));
      return tell(true);
    }
    if (!isWanted) return;
    images = images.filter((one) => one.id !== id);
    refused = [...refused, { name, because: answer.because }];
    tell(false);
  }

  return {
    // Says how many are on their way.
    add: (files: readonly Given[]): number => {
      if (!files.length) return 0;
      if (images.every(({ saved }) => saved)) refused = [];
      const looked = files.map((file) => ({ file, because: refusedBefore(file) }));
      const good = looked.flatMap(({ file, because }) => (because ? [] : [file]));
      const taken = good.slice(0, Math.max(0, mostImages - images.length)).map((file) => ({ id: newId(), file }));
      refused = [...refused, ...looked.flatMap(({ file: { name }, because }) => (because ? [{ name, because }] : []))];
      hasTooMany = taken.length < good.length;
      images = [...images, ...taken.map(({ id, file: { blob } }) => ({ id, blob, saved: null }))];
      tell(false);
      taken.forEach(({ id, file }) => void send(id, file));
      return taken.length;
    },
    remove: (id: string): void => {
      const gone = images.find((one) => one.id === id);
      images = images.filter((one) => one !== gone);
      hasTooMany = false;
      tell(true);
      if (gone?.saved && !gone.saved.wasNamed) remove(id);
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

export const savedOf = (images: readonly Attached[]): readonly DraftImage[] => images.flatMap(({ saved }) => (saved ? [saved] : []));

const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

// What the browser kept can be of another version, or broken.
export function draftImagesIn(value: unknown): readonly DraftImage[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, mostImages).flatMap((one) => {
    const { id, type, width, height, bytes, wasNamed } = one ?? {};
    if (typeof id !== "string" || !types.includes(type) || ![width, height, bytes].every(isSize)) return [];
    return [{ id, type, width, height, bytes, ...(wasNamed === true && { wasNamed }) }];
  });
}
