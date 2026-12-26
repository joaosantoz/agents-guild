import type { Did } from "../../core/ports/conversations.ts";
import { type Fields, textOf } from "./fields.ts";

// A command can have megabytes, and only its beginning is shown.
export const longestWords = 1000;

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

// What the app knows of a tool: its kind, and which fields say what it did. Another tool has only its name.
export type Tool = { readonly doing: "command" | "reading" | "editing" | "searching" | "web"; readonly didOf: (input: Fields) => Did | null };
