import { categoryNameOf, isValidCategoryName } from "../ports/categories.ts";
import { hiddenCharacter, isValidName, normalName } from "../ports/names.ts";
import { longestDescription } from "../ports/store.ts";
import { bytesOf, hasControls } from "../text.ts";
import { type Reader, textWith } from "./file-readers.ts";

// Of a project and its prefix.
export const longestLine = 100;
const longestPath = 4096;
const [quote, backslash, colon] = [0x22, 0x5c, 0x3a];

export const lineUpTo = (longest: number): Reader<string> =>
  textWith((text) => {
    if (text === "" || text !== text.trim()) return "is empty, or has a space at one end";
    if (hiddenCharacter.test(text)) return "has a character that can't be seen";
    return [...text].length > longest ? `has more than ${longest} characters` : null;
  });
export const line = lineUpTo(longestLine);

export const nameWith = (isValid: (name: string) => boolean, asSaved: (name: string) => string): Reader<string> => textWith((name) => (isValid(name) && asSaved(name) === name ? null : "isn't a name that the page accepts"));
export const botName = nameWith(isValidName, normalName);
export const categoryName = nameWith(isValidCategoryName, categoryNameOf);

export const description = textWith((text) => {
  if (hasControls(text)) return "has a control character";
  return [...text].length > longestDescription ? `has more than ${longestDescription} characters` : null;
});

export function problemWithFolder(path: string): string | null {
  if (hiddenCharacter.test(path)) return "has a character that can't be seen";
  if (bytesOf(path) > longestPath) return `has more than ${longestPath} bytes`;
  const isWhole = path.startsWith("/") && path.slice(1).split("/").every((part) => part !== "" && part !== "." && part !== "..");
  return isWhole ? null : 'isn\'t a whole path, without "." or ".." and without "/" at the end';
}
export const folder = textWith(problemWithFolder);

function fieldsIn(root: unknown): number {
  const left = [root];
  let count = 0;
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== "object" || value === null) continue;
    const inside: readonly unknown[] = Object.values(value);
    if (!Array.isArray(value)) count += inside.length;
    for (const item of inside) left.push(item);
  }
  return count;
}

// The text is a valid JSON, so a colon outside a text always follows the name of a field.
function fieldsWrittenIn(text: string): number {
  let count = 0;
  let isInText = false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (isInText && code === backslash) index += 1;
    if (code === quote) isInText = !isInText;
    if (code === colon && !isInText) count += 1;
  }
  return count;
}

// JSON.parse keeps only the last of two fields with the same name, so the other one would be lost in silence.
const hasFieldTwice = (text: string, value: unknown): boolean => fieldsWrittenIn(text) !== fieldsIn(value);

function parsed(bytes: Uint8Array): { readonly text: string; readonly value: unknown } | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, value: JSON.parse(text) };
  } catch {
    return null;
  }
}

const headOf = (value: unknown): { readonly format: unknown; readonly version: unknown } => ({ format: undefined, version: undefined, ...(typeof value === "object" ? value : null) });

export type FormatOfFile = { readonly name: string; readonly format: string; readonly version: number; readonly largest: number };

const refused = (problem: string) => ({ kind: "refused", problem }) as const;

// What is wrong with the whole file. The fields are read after it.
export function jsonOfFormat(bytes: Uint8Array, expected: FormatOfFile): { readonly kind: "read"; readonly value: unknown } | { readonly kind: "refused"; readonly problem: string } {
  if (bytes.length > expected.largest) return refused(`${expected.name} has more than ${expected.largest / 1024 / 1024} MB.`);
  const json = parsed(bytes);
  if (!json) return refused(`${expected.name} isn't a whole JSON in UTF-8. It may have been cut.`);
  const { format, version } = headOf(json.value);
  if (format !== expected.format) return refused(`${expected.name} isn't of this format: its "format" must be "${expected.format}".`);
  if (version !== expected.version) return refused(`${expected.name} has another version of the format. This version of the app reads only the version ${expected.version}.`);
  if (hasFieldTwice(json.text, json.value)) return refused(`${expected.name} has an object with the same field twice.`);
  return { kind: "read", value: json.value };
}
