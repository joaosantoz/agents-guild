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

export interface ImageStore {
  image(id: string): ImageRow | null;
  add(image: Image, sha256: string, nowMilliseconds: number): void;
  markDeleted(id: string, nowMilliseconds: number): void;
}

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
  // The unfinished one too.
  remove(id: string): Promise<void>;
}
