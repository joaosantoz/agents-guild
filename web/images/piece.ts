import type { AttachedFileType } from "../../contract/attached-files.ts";

const megabyte = 1024 * 1024;

export const sizeText = (bytes: number): string => (bytes < megabyte ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / megabyte).toFixed(1)} MB`);

// The texts that keep their ending. The server saves the others as text.
export const textEndings: readonly string[] = ["md", "txt", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "ini", "conf", "log", "html", "css", "scss", "xml", "sql", "sh", "bash", "zsh", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "php", "js", "mjs", "cjs", "jsx", "ts", "mts", "tsx", "vue", "diff", "patch"];

export const textEndingOf = (name: string): string | null => {
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return textEndings.includes(ending) ? ending : null;
};

// The ending in capitals, or `Text` for one that the app saves as text.
export const kindText = (name: string, type: AttachedFileType): string => (type === "application/pdf" ? "PDF" : (textEndingOf(name)?.toUpperCase() ?? "Text"));

// Two lines of a piece in the field, less a wide letter at the end of each one.
const roomOfName = 2 * (174 - 12);
const shortEnd = 14;

// A long name is cut in the middle, so that its end always shows.
export function shortName(name: string, widthOf: (text: string) => number): string {
  if (widthOf(name) <= roomOfName) return name;
  const letters = Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment);
  const end = letters.slice(-shortEnd).join("");
  const cut = (count: number) => `${letters.slice(0, count).join("").trimEnd()}…${end}`;
  const counts = Array.from({ length: Math.max(0, letters.length - shortEnd) }, (_, count) => count);
  return cut(counts.findLast((count) => widthOf(cut(count)) <= roomOfName) ?? 0);
}

const lastPart = (line: string) => (line.startsWith("file:///") ? decoded(line) : line).split("/").at(-1);

// A program that copies files can bring their names or paths as text too. Then the files count.
export function isOnlyNames(text: string, names: readonly string[]): boolean {
  // One program writes an accent as one character, and another as two.
  const known = names.map((name) => name.normalize("NFC"));
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.length <= known.length && lines.every((line) => known.includes((lastPart(line) ?? "").normalize("NFC")));
}

function decoded(line: string): string {
  try {
    return decodeURIComponent(line);
  } catch {
    return line;
  }
}
