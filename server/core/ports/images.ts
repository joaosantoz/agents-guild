import type { ReadFile } from "./files.ts";

export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export type Image = {
  readonly id: string;
  readonly type: ImageType;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
};

export type ImageRow = Image & { readonly sha256: string; readonly isDeleted: boolean };

export type AttachedType = "text/plain" | "application/pdf";

// A file of a message that isn't an image. It is saved, copied, counted and deleted as an image is. The ending is only for the copy that a bot receives.
export type AttachedFile = { readonly id: string; readonly type: AttachedType; readonly name: string; readonly ending: string; readonly bytes: number };
export type AttachedRow = AttachedFile & { readonly sha256: string; readonly isDeleted: boolean };

// "position" is its place among all that the message has. The images take the other places.
export type ShownFile = Omit<AttachedFile, "ending"> & { readonly position: number; readonly isDeleted: boolean };

// The files count too.
export const mostImages = 5;

export const endingOf: Readonly<Record<ImageType, string>> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

// A text with another ending is saved as "txt".
export const fileEndings: readonly string[] = ["md", "txt", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "ini", "conf", "log", "html", "css", "scss", "xml", "sql", "sh", "bash", "zsh", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "js", "mjs", "cjs", "jsx", "ts", "mts", "tsx", "vue", "diff", "patch", "pdf"];

// Each writer has its own unfinished name, because a message can go out while a start still separates the same file.
export const unfinishedCopy = { ofMessage: ".part", ofStart: ".start.part" };

export type ShownImage = Image & { readonly isDeleted: boolean };

// Without the field when the message has none.
export type ShownAttached = { readonly images?: readonly ShownImage[]; readonly files?: readonly ShownFile[] };

// What an agent opens, when that is less than what a message can have.
// `mostBytesOfFile` is only of an agent that opens files with a limit.
export type ImageLimits = { readonly types: readonly ImageType[]; readonly mostBytes: number; readonly mostBytesOfFile?: Readonly<Record<AttachedType, number>> };

// By the name of the agent in the configuration.
export type LimitsOfAgents = Readonly<Record<string, ImageLimits>>;

// What a bot receives for an image, or for a file, which has a name. `notSeen`: its terminal opened without the rule to read images.
export type SentImage = ({ readonly path: string } | { readonly path: null; readonly because: "deleted" | "notHere" | "notSeen" }) & { readonly name?: string };

// Nothing is saved. `offAndOn`: these bots see images after the user turns them off and on. `limits`: their agent doesn't open one of the images, or of the files.
export type ImagesRefusal =
  | { readonly kind: "imageRefused"; readonly because: "notFound" | "deleted" | "notHere"; readonly isFile?: true }
  | { readonly kind: "imagesNotSeen"; readonly because: "agent" | "offAndOn"; readonly isFile?: true; readonly bots: readonly { readonly bot: number; readonly name: string }[] }
  | { readonly kind: "imagesNotSeen"; readonly because: "limits"; readonly isFile?: true; readonly limits: ImageLimits; readonly bots: readonly { readonly bot: number; readonly name: string }[] };

// `images` has the files too, in the order of the message, and `files` says which ones they are. `filesSeenBy`: the agents that open a file.
export type NewImages = { readonly images?: readonly string[]; readonly files?: readonly string[]; readonly seenBy?: readonly string[]; readonly filesSeenBy?: readonly string[]; readonly limitsOfAgents?: LimitsOfAgents };

export type ImageOwner = { readonly bot: number } | { readonly room: number };

// `onlyHere`: the ones that no other conversation or room shows. They are deleted with their owner.
export type ImagesSpace = { readonly images: number; readonly bytes: number; readonly onlyHere: number };

export type FilesSpace = { readonly files: number; readonly bytes: number; readonly onlyHere: number };
export type AttachedSpace = ImagesSpace & { readonly files: FilesSpace };

// Where only one line fits, for a message without text.
export function attachedInWords({ images = [], files = [] }: ShownAttached = {}): string {
  const counted = [{ count: images.length, name: "image" }, { count: files.length, name: "file" }].filter(({ count }) => count > 0);
  const [only, other] = counted;
  if (only && !other && only.count === 1) return only.name === "image" ? "Image" : "File";
  return counted.map(({ count, name }) => `${count} ${name}${count === 1 ? "" : "s"}`).join(" and ");
}

export interface ImageStore {
  image(id: string): ImageRow | AttachedRow | null;
  add(image: Image | AttachedFile, sha256: string, nowMilliseconds: number): void;
  markDeleted(id: string, nowMilliseconds: number): void;
  // False when a message has the image, which then stays. One statement reads and marks it, so a message saved before always keeps it.
  markDeletedIfUnsent(id: string, nowMilliseconds: number): boolean;
  spaceOf(owner: ImageOwner): AttachedSpace;
}

// What a bot received, by its path in the folder of that bot.
export type ImageOfBot = { readonly id: string; readonly path: string };

// A file is unfinished until its line is in the database.
export interface ImageFiles {
  sha256Of(bytes: Uint8Array): string;
  writeUnfinished(id: string, bytes: Uint8Array): Promise<void>;
  finish(id: string): Promise<void>;
  removeUnfinished(id: string): Promise<void>;
  readUnfinished(id: string): Promise<ReadFile>;
  unfinished(): Promise<readonly string[]>;
  finished(): Promise<readonly string[]>;
  has(id: string): Promise<boolean>;
  read(id: string): Promise<ReadFile>;
  removeUnfinishedOfBots(): Promise<void>;
  // The ones that an earlier version gave as a second name of the saved file.
  sharedWithBots(): Promise<readonly ImageOfBot[]>;
  separate(image: ImageOfBot): Promise<void>;
  // The unfinished one too.
  remove(id: string): Promise<void>;
}
