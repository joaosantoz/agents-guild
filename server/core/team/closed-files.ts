import { isInside } from "../ports/folders.ts";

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

// The folders of the app are the one of its data and the ones of its configuration. The user can put the configuration beside the folders of the bots, and those stay open.
export function closedFileOf(folder: string, path: string, foldersOfApp: readonly string[]): ClosedFile | null {
  if (foldersOfApp.some((closed) => isBelow(path, closed) && !isBelow(folder, closed))) return "fileOfApp";
  return hasClosedName(folder, path) ? "closedKind" : null;
}
