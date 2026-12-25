import { turnsText } from "./address.ts";

// `line` is only for the page: the server receives the path without it.
export type FilePath = { readonly path: string; readonly line: number | null };

const mostBytes = 4096;
const withLine = /^(.*?):([1-9]\d{0,8})(?::\d+)?$/s;
const scheme = /^[a-z][a-z\d+.-]*:/i;
// A sign that ends or turns a line, a pattern of many files, and the bar of another system.
const neverInPath = /[\p{Cc}\u2028\u2029*\\]/u;
const ending = /[^/]\.([a-z\d]{1,8})$/i;
const endingAfterFolder = /\.[a-z\d]{1,8}$/i;

// A name alone in code is a file only with one of these, because `Math.max` and `console.log` have a dot too.
const knownEndings = new Set(
  "astro bash bat c cc cfg cjs clj conf cpp cs css csv cts dart diff ex exs gif go gql gradle graphql h hpp html ini ipynb java jpeg jpg js json jsonc jsonl jsx kt less lock lua md mdx mjs mts patch php pl plist png prisma proto ps1 py r rb rs rst sass scala scss sh sql svelte svg swift tf toml ts tsv tsx txt vue webp xml yaml yml zig zsh".split(" "),
);
const knownNames = new Set(["CHANGELOG", "Dockerfile", "Gemfile", "Justfile", "LICENSE", "Makefile", "Procfile", "README"]);

function looksLikeFile(path: string, isCode: boolean): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (isCode && knownNames.has(name)) return true;
  if (name !== path) return endingAfterFolder.test(name);
  return isCode && knownEndings.has(ending.exec(name)?.[1]?.toLowerCase() ?? "");
}

// It says only that a text looks like the path of a file. The server decides what opens.
export function pathOf(written: string, isCode: boolean): FilePath | null {
  if (written.length > mostBytes + 24) return null;
  const [, path = written, line] = withLine.exec(written) ?? [];
  if (scheme.test(path) || path.startsWith("//") || path.includes("://") || neverInPath.test(path) || path.search(turnsText) >= 0 || !path.isWellFormed()) return null;
  if (/\s/.test(path) && !(isCode && /^\.?\//.test(path))) return null;
  if (!looksLikeFile(path, isCode) || new TextEncoder().encode(path).length > mostBytes) return null;
  return { path, line: line === undefined ? null : Number(line) };
}
