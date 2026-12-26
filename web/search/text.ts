import type { SavedMessageAnswer, SearchAuthor, SearchResult } from "../../contract/search.ts";
import { stampText } from "../list/time.ts";
import type { Sent } from "./requests.ts";
import type { Finding } from "./model.ts";

export type Segment = { readonly text: string; readonly isMatch: boolean };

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

function placeText({ kind, place }: SearchResult): string {
  if (kind === "bot") return "Bot";
  if (kind === "room") return "Room";
  if (place.kind === "room") return place.thread === undefined ? `Room ${place.name}` : `Thread in ${place.name}`;
  if (place.kind === "conversation") return `Conversation of ${place.name}`;
  return `${kind === "comment" ? "Comment on " : ""}${place.key} ${place.title}`;
}

export function whereText(result: SearchResult): string {
  const { author, atMilliseconds, project } = result;
  return [placeText(result), ...(project ? [`Project ${project.name}`] : []), ...(author ? [authorName(author), stampText(atMilliseconds)] : [])].join(" · ");
}

export function savedText(sent: Sent<SavedMessageAnswer>, piece: SearchResult["piece"], from: "search" | "quote" = "search"): { readonly text: string; readonly note: string } {
  if (sent.kind === "refused") return { text: segmentsOf(piece).map(({ text }) => text).join(""), note: `Only the piece from the ${from} is shown. ${sent.message}` };
  const { text, cutFrom } = sent.answer;
  return { text, note: cutFrom === null ? "" : `Only the start is shown: the whole text has ${cutFrom.toLocaleString("en")} characters.` };
}

export function statusText({ text, answer, problem }: Finding): string {
  if (!text.trim() || problem) return "";
  if (!answer) return "Searching…";
  const { results, hasMore } = answer;
  if (!results.length) return answer.text === text ? "Nothing was found." : "Searching…";
  if (hasMore) return `The first ${results.length} results. Write more words to find others.`;
  return results.length === 1 ? "1 result." : `${results.length} results.`;
}
