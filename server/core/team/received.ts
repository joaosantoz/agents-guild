import { marksIn } from "../ports/conversations.ts";
import type { Sent } from "../ports/deliveries.ts";
import { importedMark } from "../ports/team-import.ts";
import { cleaned, goOnText } from "./text.ts";

export type Received = { readonly text: string; readonly sent: Sent | null };

const header = /<guild id="([^"]*)" (from|room)="[^"]*">\n/g;
const ending = "</guild>";
// The header of the app from which the team was brought. Its number is the one of the delivery.
const oldHeader = /<hc from="[^"<>]*"(?: name="[^"<>]*")? message="([1-9]\d*)"(?: written="[^"<>]*")?>/g;
const oldEnding = "</hc>";

const withPlainLines = (text: string) => text.replaceAll(/\r\n?/g, "\n");
// An agent can get the line of a path between backticks, which the saved text doesn't have.
const withPlainPaths = (text: string) => text.replaceAll(/^([^\S\r\n\u2028\u2029]*)`(["']?\/.*)`([^\S\r\n\u2028\u2029]*)$/gm, "$1$2$3");
// Claude Code puts a backslash in its own mark of a pasted text when a message names it.
const withPlainMarks = (text: string) => text.replaceAll(/<[\\/]*(?=pasted_content\b)/g, (start) => start.replaceAll("\\", ""));
const comparable = (text: string) => withPlainMarks(withPlainPaths(text));
const linesOf = (text: string) => text.split("\n");
const withoutParts = (body: string, { parts }: Sent) => (parts !== null && comparable(body).startsWith(comparable(parts)) ? linesOf(body).slice(linesOf(parts).length - 1).join("\n") : body);
const isSame = (body: string, { kind, text }: Sent) => comparable(body).trimEnd() === comparable(cleaned(kind === "goOn" ? goOnText : text)).trimEnd();
const isRoomText = ({ room, kind }: Sent) => room !== null && kind === "message";
// That app wrote "<" as "&lt;" before its own name, and one "amp;" more in each "&lt;" that was already in the text.
const withoutOldEscapes = (body: string) => body.replaceAll(/&((?:amp;)*)lt;/g, (_whole, before: string) => (before ? `&${before.slice("amp;".length)}lt;` : "<"));
const isSameAsOld = (body: string, { kind, room, text }: Sent) => kind === "message" && room === null && withoutOldEscapes(body).trimEnd() === withPlainLines(text).trimEnd();
const typed = (text: string): readonly Received[] => (text.trim() ? [{ text: text.trim(), sent: null }] : []);

type Header = { readonly index: number; readonly opening: string; readonly mark: string; readonly place: string | null };

function headersIn(text: string): readonly Header[] {
  const present = [...text.matchAll(header)].map(({ index, 0: opening, 1: mark = "", 2: place = "" }) => ({ index, opening, mark, place }));
  const old = [...text.matchAll(oldHeader)].map(({ index, 0: opening, 1: number }) => ({ index, opening, mark: importedMark(Number(number)), place: null }));
  return old.length ? [...present, ...old].toSorted((one, other) => one.index - other.index) : present;
}

function shownText({ opening, place }: Header, inside: string, sent: Sent): string | null {
  if (place === null) return isSameAsOld(inside, sent) ? sent.text : null;
  const isOfRoom = isRoomText(sent);
  if (isOfRoom !== (place === "room")) return null;
  const body = withoutParts(inside, sent);
  if (isOfRoom) return `${opening}${body}${ending}`;
  if (!isSame(body, sent)) return null;
  return sent.kind === "goOn" ? goOnText : sent.text;
}

export function receivedIn(received: string, sentWith: (marks: readonly string[]) => readonly Sent[]): readonly Received[] {
  const text = withPlainLines(received);
  const headers = headersIn(text);
  const marks = [...new Set([...marksIn(text), ...headers.map(({ mark }) => mark)])];
  const unused = new Map((marks.length ? sentWith(marks) : []).map((sent) => [sent.mark, sent]));
  const parts: Received[] = [];
  let from = 0;
  for (const found of headers) {
    const { index, opening, mark, place } = found;
    const sent = unused.get(mark);
    const close = place === null ? oldEnding : ending;
    const end = text.indexOf(close, index);
    if (!sent || index < from || end === -1) continue;
    const shown = shownText(found, text.slice(index + opening.length, end), sent);
    if (shown === null) continue;
    unused.delete(mark);
    parts.push(...typed(text.slice(from, index)), { text: shown, sent });
    from = end + close.length;
  }
  return from ? [...parts, ...typed(text.slice(from))] : [{ text: received, sent: null }];
}
