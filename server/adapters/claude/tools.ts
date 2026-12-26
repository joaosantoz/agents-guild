import type { Doing } from "../../core/ports/background.ts";
import { fieldsOf, textOf } from "../lines/fields.ts";
import { opened, ran, searched, searchedWeb, type Tool, withFile } from "../lines/did.ts";

const longestLooked = 2000;
const guildCommand = /(?:^|[\s;&|(])(?:'[^'\n]*\/bin\/(?:guild|team)'|"[^"\n]*\/bin\/(?:guild|team)"|[^\s'"]*\/bin\/(?:guild|team))\s+(?:message\s+(?!(?:list|cancel)\b)|room\s+write\b)/;

const command: Tool = { doing: "command", didOf: (input) => ran(input.command) };
const search: Tool = { doing: "searching", didOf: ({ pattern, path }) => searched(pattern, path) };

export const tools: ReadonlyMap<string, Tool> = new Map([
  ["Bash", command],
  ["PowerShell", command],
  ["Read", { doing: "reading", didOf: (input) => withFile("read", input.file_path) }],
  ["NotebookRead", { doing: "reading", didOf: (input) => withFile("read", input.notebook_path) }],
  ["Edit", { doing: "editing", didOf: (input) => withFile("edited", input.file_path) }],
  ["MultiEdit", { doing: "editing", didOf: (input) => withFile("edited", input.file_path) }],
  ["Write", { doing: "editing", didOf: (input) => withFile("wrote", input.file_path) }],
  ["NotebookEdit", { doing: "editing", didOf: (input) => withFile("edited", input.notebook_path) }],
  ["Grep", search],
  ["Glob", search],
  ["LS", { doing: "searching", didOf: (input) => withFile("listed", input.path) }],
  ["WebFetch", { doing: "web", didOf: (input) => opened(input.url) }],
  ["WebSearch", { doing: "web", didOf: (input) => searchedWeb(input.query) }],
]);

export function doingOf(name: unknown, input: unknown): Doing {
  const kind = tools.get(textOf(name) ?? "")?.doing ?? "tool";
  const words = kind === "command" ? (textOf(fieldsOf(input).command) ?? "").slice(0, longestLooked) : "";
  return guildCommand.test(words) ? "message" : kind;
}
