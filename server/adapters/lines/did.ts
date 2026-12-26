import type { Did } from "../../core/ports/conversations.ts";
import { type Fields, textOf } from "./fields.ts";

// A command can have megabytes, and only its beginning is shown.
const longestWords = 1000;

export function wordsOf(value: unknown): string | null {
  const text = textOf(value)?.trimStart().slice(0, longestWords).trimEnd();
  return text || null;
}

export function ran(command: unknown): Did | null {
  const words = wordsOf(command);
  return words === null ? null : { kind: "ran", command: words };
}

export function withFile(kind: "read" | "edited" | "wrote" | "listed", value: unknown): Did | null {
  const path = wordsOf(value);
  return path === null ? null : { kind, path };
}

export function searched(value: unknown, place: unknown): Did | null {
  const words = wordsOf(value);
  return words === null ? null : { kind: "searched", words, place: wordsOf(place) };
}

export function opened(value: unknown): Did | null {
  const address = wordsOf(value);
  return address === null ? null : { kind: "opened", address };
}

export function searchedWeb(value: unknown): Did | null {
  const words = wordsOf(value);
  return words === null ? null : { kind: "searchedWeb", words };
}

// What a search in the content of files asked. `path` is the folder or the file, and `hasContext` says if it also shows the lines around.
export type Search = { readonly path: unknown; readonly glob: unknown; readonly showsContent: boolean; readonly isNumbered: boolean; readonly hasContext: boolean };

// What the app knows of a tool: its kind, and which fields say what it did. Another tool has only its name.
// `didOf` has the words for a line, which can be cut. `pathOf` and `searchOf` give the fields whole, to know which files the step can show.
export type Tool = {
  readonly doing: "command" | "reading" | "editing" | "searching" | "web";
  readonly didOf: (input: Fields) => Did | null;
  readonly pathOf?: (input: Fields) => unknown;
  readonly searchOf?: (input: Fields) => Search;
};

export const onFile = (doing: Tool["doing"], kind: Parameters<typeof withFile>[0], field: string): Tool => ({ doing, didOf: (input) => withFile(kind, input[field]), pathOf: (input) => input[field] });
