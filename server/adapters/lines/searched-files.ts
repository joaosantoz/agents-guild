import type { OpenedStep } from "../../core/ports/steps.ts";
import type { Search } from "./did.ts";

type Files = OpenedStep["files"];

// No system opens a longer path.
export const longestPath = 4096;
const mostNamesInLine = 50;
const mostNames = 2000;
// What the search says for itself, between the lines of the files.
const saidBySearch = /^(?:--|No (?:matches|files) found\.?|\[Showing results with pagination = [^/]*\]|\[Results truncated: .*\])$/;
const numbered = /[:-](?=\d+[:-])/g;
const partOfPath = /^[^:]*(?::\d*)?$/;
const ofOneFile = /^\d+[:-]/;

// A pattern that leaves files out doesn't show them.
export const filesOfGlob = (glob: unknown): readonly string[] => (typeof glob === "string" ? glob.split(/[\s,{}]+/).filter((part) => part !== "" && !part.startsWith("!")) : []);

const colon = /:/g;

const beforeEach = (line: string, mark: RegExp): readonly string[] => [...line.matchAll(mark)].map(({ index }) => line.slice(0, index)).filter((name) => name !== "");

// Each line begins with the path of its file, and the path can have the same characters that end it. So every possible path counts.
function namesIn(line: string, { path, isNumbered, hasContext }: Search): Files {
  // A search in one file, which the step names, writes only the lines.
  const isInFile = typeof path === "string" && (!isNumbered || ofOneFile.test(line));
  if (hasContext && !isNumbered) return "notKnown";
  const names = beforeEach(line, isNumbered ? numbered : colon);
  if (names.length > mostNamesInLine) return "notKnown";
  return names.length || isInFile ? names : "notKnown";
}

// The last line of a cut result can end inside its path, before any content.
const isPartOfPath = (line: string, { isNumbered, hasContext }: Search): boolean => (isNumbered || !hasContext) && line.length <= longestPath && partOfPath.test(line) && !beforeEach(line, numbered).length;

// The files that the result of a search names. `isCut` says that its last line can be only a part.
export function filesInResult(text: string, isCut: boolean, search: Search): Files {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "" && !saidBySearch.test(line));
  const found = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const names = search.showsContent ? namesIn(line, search) : [line, ...beforeEach(line, colon).slice(-1)];
    if (names === "notKnown" && !(isCut && index === lines.length - 1 && isPartOfPath(line, search))) return names;
    if (names !== "notKnown") names.forEach((name) => found.add(name));
    if (found.size > mostNames) return "notKnown";
  }
  return [...found];
}
