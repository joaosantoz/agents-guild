import { areNested, isInside } from "../ports/folders.ts";

export type ClosedFile = "fileOfApp" | "closedKind";

const keyEndings = [".pem", ".key", ".p12", ".pfx", ".ppk", ".jks", ".keystore", ".kdbx"];
const keyNames = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.(?:json|csv|xml|ya?ml|ini|toml|txt))?)$/;

// Only the part below the folder counts, because the user chose the folder.
export function hasClosedName(folder: string, path: string): boolean {
  const parts = path.slice(folder.length).toLowerCase().split("/").filter((part) => part !== "" && part !== ".");
  const name = parts.at(-1) ?? "";
  return parts.some((part) => part.startsWith(".")) || keyNames.test(name) || keyEndings.some((ending) => name.endsWith(ending));
}

const isBelow = (path: string, folder: string): boolean => isInside(path.toLowerCase(), folder.toLowerCase());

// The folders of the app are the one of its data and the ones of its configuration. The list can also have one file, such as the one of a token. The user can put the configuration beside the folders of the bots, and those stay open.
export function closedFileOf(folder: string, path: string, foldersOfApp: readonly string[]): ClosedFile | null {
  if (foldersOfApp.some((closed) => path.toLowerCase() === closed.toLowerCase() || (isBelow(path, closed) && !isBelow(folder, closed)))) return "fileOfApp";
  return hasClosedName(folder, path) ? "closedKind" : null;
}

// Why a folder can't be in the list of the configuration. Every path is a real one.
export function openFolderProblem(folder: string, home: string, foldersOfApp: readonly string[]): string | null {
  if (folder === home || folder === "/" || isInside(home, folder)) return "is your home folder or one above it. Choose a smaller folder";
  if (foldersOfApp.some((closed) => areNested(folder, closed))) return "is a folder of the data or of the configuration of the app, is inside it or contains it";
  return hasClosedName("", folder) ? "has a name that begins with a dot, or the name of a key, and those aren't opened" : null;
}
