import type { Doing } from "../../core/ports/background.ts";
import { fieldsOf, textOf } from "../lines/fields.ts";
import { onFile, opened, ran, searched, searchedWeb, type Tool } from "../lines/did.ts";

const longestLooked = 2000;
const guildCommand = /(?:^|[\s;&|(])(?:'[^'\n]*\/bin\/(?:guild|team)'|"[^"\n]*\/bin\/(?:guild|team)"|[^\s'"]*\/bin\/(?:guild|team))\s+(?:message\s+(?!(?:list|cancel)\b)|room\s+write\b)/;

const command: Tool = { doing: "command", didOf: (input) => ran(input.command) };
const search: Tool = { doing: "searching", didOf: ({ pattern, path }) => searched(pattern, path), pathOf: ({ path }) => path };
const contextFields = ["-A", "-B", "-C", "context"];
const contentSearch: Tool = {
  ...search,
  searchOf: (input) => ({ path: input.path, glob: input.glob, showsContent: input.output_mode === "content", isNumbered: input["-n"] !== false, hasContext: contextFields.some((field) => Boolean(input[field])) }),
};

export const tools: ReadonlyMap<string, Tool> = new Map([
  ["Bash", command],
  ["PowerShell", command],
  ["Read", onFile("reading", "read", "file_path")],
  ["NotebookRead", onFile("reading", "read", "notebook_path")],
  ["Edit", onFile("editing", "edited", "file_path")],
  ["MultiEdit", onFile("editing", "edited", "file_path")],
  ["Write", onFile("editing", "wrote", "file_path")],
  ["NotebookEdit", onFile("editing", "edited", "notebook_path")],
  ["Grep", contentSearch],
  ["Glob", search],
  ["LS", onFile("searching", "listed", "path")],
  ["WebFetch", { doing: "web", didOf: (input) => opened(input.url) }],
  ["WebSearch", { doing: "web", didOf: (input) => searchedWeb(input.query) }],
]);

export function doingOf(name: unknown, input: unknown): Doing {
  const kind = tools.get(textOf(name) ?? "")?.doing ?? "tool";
  const words = kind === "command" ? (textOf(fieldsOf(input).command) ?? "").slice(0, longestLooked) : "";
  return guildCommand.test(words) ? "message" : kind;
}
