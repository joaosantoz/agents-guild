export interface Folders {
  realPath(folder: string): Promise<string | null>;
  digestOf(folder: string, name: string): Promise<string | null>;
  textOf(folder: string, name: string): Promise<string | null>;
  createFile(folder: string, name: string, text: string): Promise<"created" | "alreadyExists">;
}

// Of a folder that doesn't exist, "realPath" follows the links of the part that exists.
export type FolderState = { readonly realPath: string; readonly kind: "folder" | "missing" | "notAFolder" };

const unreachable: readonly unknown[] = ["EACCES", "ELOOP", "ENAMETOOLONG", "ENOTDIR"];

// A path that the system doesn't let the app follow to its end. With ENOTDIR, a part of it is a file.
export const isUnreachable = (error: unknown): boolean => error instanceof Error && "code" in error && unreachable.includes(error.code);

export const isInside = (folder: string, other: string): boolean => folder.startsWith(other.endsWith("/") ? other : `${other}/`);

export const areNested = (one: string, other: string): boolean => one === other || isInside(one, other) || isInside(other, one);
