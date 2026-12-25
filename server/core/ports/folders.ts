export interface Folders {
  realPath(folder: string): Promise<string | null>;
  digestOf(folder: string, name: string): Promise<string | null>;
  textOf(folder: string, name: string): Promise<string | null>;
  createFile(folder: string, name: string, text: string): Promise<"created" | "alreadyExists">;
}

export const isInside = (folder: string, other: string): boolean => folder.startsWith(other.endsWith("/") ? other : `${other}/`);

export const areNested = (one: string, other: string): boolean => one === other || isInside(one, other) || isInside(other, one);
