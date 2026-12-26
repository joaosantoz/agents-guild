import type { ShownImage } from "../../contract/images.ts";

// `whose` is the bot of the conversation, and null in a room. `clicked` is the image that takes the focus back.
export type OpenedFrom = { readonly images: readonly ShownImage[]; readonly atMilliseconds: number; readonly whose: string | null; readonly clicked: string };
export type Unseen = "deleted" | "notHere" | "unreadable";
export type ReadImage<Bytes> = { readonly kind: "read"; readonly bytes: Bytes } | { readonly kind: Unseen };
export type Large<Bytes> = { readonly from: OpenedFrom; readonly image: ShownImage; readonly answer: ReadImage<Bytes> | null; readonly question: { readonly isSending: boolean; readonly refusal: string | null } | null };
export type RemoveImage = (id: string) => Promise<string | null>;

export const unseenText: Readonly<Record<Unseen, string>> = {
  deleted: "Image deleted",
  notHere: "This image isn't on this computer",
  unreadable: "This image can't be read.",
};

export const unseenFor = (code: string): Unseen => ({ image_deleted: "deleted", image_not_here: "notHere", image_not_found: "notHere" } as const)[code] ?? "unreadable";

export type Counted = { readonly images?: number; readonly files?: number };

export function countText({ images = 0, files = 0 }: Counted, name: string | null = null): string {
  if (images && files) return `${images + files} files and images`;
  if (files) return files === 1 ? (name ?? "File") : `${files} files`;
  return images === 1 ? "Image" : `${images} images`;
}

// Where only text fits.
export function lineOf(counted: Counted, text: string, name: string | null = null): string {
  if (!counted.images && !counted.files) return text;
  const count = countText(counted, name);
  return text ? `${count}. ${text}` : count;
}

export const deletionText = (whose: string | null): string => `It is deleted from this computer, and ${whose ?? "the bots of this room"} can't open it anymore. The message stays.`;

type Tools<Bytes> = {
  readonly read: (id: string) => Promise<ReadImage<Bytes>>;
  readonly remove: RemoveImage;
  readonly show: (large: Large<Bytes> | null) => void;
  readonly showDeleted: (deleted: ReadonlySet<string>) => void;
};

export function createLargeImages<Bytes>({ read, remove, show, showDeleted }: Tools<Bytes>) {
  let large: Large<Bytes> | null = null;
  // The server says it at the next reading of the conversation, and the page already knows.
  let deleted: ReadonlySet<string> = new Set();

  const change = (next: Large<Bytes> | null) => {
    large = next;
    show(next);
  };

  async function open(from: OpenedFrom, image: ShownImage): Promise<void> {
    const opened = { from, image, answer: null, question: null };
    change(opened);
    const answer = await read(image.id);
    if (large?.from === from && large.image === image && !large.answer) change({ ...large, answer });
  }

  const isThere = ({ id, isDeleted }: ShownImage): boolean => !isDeleted && !deleted.has(id);
  const nextOf = (step: 1 | -1): ShownImage | null => {
    if (!large) return null;
    const { from, image } = large;
    const at = from.images.findIndex(({ id }) => id === image.id);
    return (step === 1 ? from.images.slice(at + 1).find(isThere) : from.images.slice(0, at).findLast(isThere)) ?? null;
  };

  return {
    open: (from: OpenedFrom, image: ShownImage) => void open(from, image),
    nextOf,
    turn: (step: 1 | -1): void => {
      const next = nextOf(step);
      if (large && next && !large.question) void open(large.from, next);
    },
    again: (): void => {
      if (large) void open(large.from, large.image);
    },
    // The bytes came, and the browser can't draw them.
    cannotDraw: (): void => {
      if (large) change({ ...large, answer: { kind: "unreadable" } });
    },
    close: () => change(null),
    ask: (): void => {
      if (large) change({ ...large, question: { isSending: false, refusal: null } });
    },
    keep: (): void => {
      if (large) change({ ...large, question: null });
    },
    // Says which image was deleted.
    remove: async (): Promise<string | null> => {
      if (!large?.question || large.question.isSending) return null;
      const { from, image } = large;
      change({ ...large, question: { isSending: true, refusal: null } });
      const refusal = await remove(image.id);
      if (refusal === null) {
        deleted = new Set([...deleted, image.id]);
        showDeleted(deleted);
      }
      if (large?.from !== from || large.image !== image) return null;
      if (refusal !== null) {
        if (large.question) change({ ...large, question: { isSending: false, refusal } });
        return null;
      }
      change(null);
      return image.id;
    },
  };
}
