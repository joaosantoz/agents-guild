import type { SavedMessageAnswer, SearchAuthor, SearchChoice, SearchResult } from "../../contract/search.ts";
import { oneLine } from "../formatted/plain.ts";
import { stampText } from "../list/time.ts";
import type { Sent } from "./requests.ts";
import { type Finding, isOfNow } from "./model.ts";

export type Segment = { readonly text: string; readonly isMatch: boolean };

// The same words as the server reads in a text.
const words = /[\p{L}\p{N}\p{Co}][\p{L}\p{N}\p{M}\p{Co}]*/gu;

// The piece as it is read, without the signs of its format. What the user wrote stays as it is, and so does a piece that would lose a word that was found, such as one in the address of a link.
export function plainPiece({ piece, author }: Pick<SearchResult, "piece" | "author">): SearchResult["piece"] {
  if (author?.kind === "user") return piece;
  const wanted = new Set(piece.matches.map(([start, end]) => piece.text.slice(start, end)));
  const text = oneLine(piece.text, { before: piece.isCutBefore, after: piece.isCutAfter });
  const found = [...text.matchAll(words)].filter(([word]) => wanted.has(word));
  if (new Set(found.map(([word]) => word)).size < wanted.size) return piece;
  return { ...piece, text, matches: found.map(({ 0: word, index }) => [index, index + word.length] as const) };
}

export function segmentsOf({ text, matches, isCutBefore, isCutAfter }: SearchResult["piece"]): readonly Segment[] {
  const ends = [0, ...matches.map(([, end]) => end)];
  const segments = matches.flatMap(([start, end], index) => [{ text: text.slice(ends[index], start), isMatch: false }, { text: text.slice(start, end), isMatch: true }]);
  const all = [{ text: isCutBefore ? "…" : "", isMatch: false }, ...segments, { text: `${text.slice(ends.at(-1))}${isCutAfter ? "…" : ""}`, isMatch: false }];
  return all.filter((segment) => segment.text);
}

function authorName(author: SearchAuthor): string {
  if (author.kind === "user") return "You";
  return author.isRemoved ? `${author.name} (removed)` : author.name;
}

export const choices: readonly (readonly [only: SearchChoice | null, name: string])[] = [[null, "All"], ["messages", "Messages"], ["cards", "Cards"]];

function placeText({ kind, place, piece }: SearchResult): string {
  if (kind === "bot") return "Bot";
  if (kind === "room") return "Room";
  if (place.kind === "room") return place.thread === undefined ? `Room ${place.name}` : `Thread in ${place.name}`;
  if (place.kind === "conversation") return `Conversation of ${place.name}`;
  // The text of the result is already the title.
  if (kind === "card" && (piece.isCutBefore || piece.isCutAfter ? place.title.includes(piece.text) : place.title === piece.text)) return place.key;
  return `${kind === "comment" ? "Comment on " : ""}${place.key} ${place.title}`;
}

export function whereText(result: SearchResult, now: number): string {
  const { author, atMilliseconds, project } = result;
  return [placeText(result), ...(project ? [`Project ${project.name}`] : []), ...(author ? [authorName(author), stampText(atMilliseconds, now)] : [])].join(" · ");
}

export function savedText(sent: Sent<SavedMessageAnswer>, piece: SearchResult["piece"], from: "search" | "quote" = "search"): { readonly text: string; readonly note: string } {
  if (sent.kind === "refused") return { text: segmentsOf(piece).map(({ text }) => text).join(""), note: `Only the piece from the ${from} is shown. ${sent.message}` };
  const { text, cutFrom } = sent.answer;
  return { text, note: cutFrom === null ? "" : `Only the start is shown: the whole text has ${cutFrom.toLocaleString("en")} characters.` };
}

export function statusText(finding: Finding): string {
  const { text, answer, problem } = finding;
  if (!text.trim() || problem) return "";
  if (!answer) return "Searching…";
  const { results, hasMore } = answer;
  if (!results.length) return isOfNow(finding) ? "Nothing was found." : "Searching…";
  if (hasMore) return `The first ${results.length} results. Write more words to find others.`;
  return results.length === 1 ? "1 result." : `${results.length} results.`;
}
