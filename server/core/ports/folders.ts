export interface Folders {
  realPath(folder: string): Promise<string | null>;
  digestOf(folder: string, name: string): Promise<string | null>;
  textOf(folder: string, name: string): Promise<string | null>;
  createFile(folder: string, name: string, text: string): Promise<"created" | "alreadyExists">;
}

// Of a folder that doesn't exist, "realPath" follows the links of the part that exists.
export type FolderState = { readonly realPath: string; readonly kind: "folder" | "missing" | "notAFolder" };

export const isInside = (folder: string, other: string): boolean => folder.startsWith(other.endsWith("/") ? other : `${other}/`);

export const areNested = (one: string, other: string): boolean => one === other || isInside(one, other) || isInside(other, one);
