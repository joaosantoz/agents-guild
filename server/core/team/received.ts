import { marksIn } from "../ports/conversations.ts";
import type { Sent } from "../ports/deliveries.ts";
import { cleaned, goOnText } from "./text.ts";

export type Received = { readonly text: string; readonly sent: Sent | null };

const header = /<guild id="([^"]*)" (from|room)="[^"]*">\n/g;
const ending = "</guild>";

const withPlainLines = (text: string) => text.replaceAll(/\r\n?/g, "\n");
const withoutParts = (body: string, { parts }: Sent) => (parts !== null && body.startsWith(parts) ? body.slice(parts.length) : body);
const isSame = (body: string, { kind, text }: Sent) => body.trimEnd() === cleaned(kind === "goOn" ? goOnText : text).trimEnd();
const isRoomText = ({ room, kind }: Sent) => room !== null && kind === "message";
const typed = (text: string): readonly Received[] => (text.trim() ? [{ text: text.trim(), sent: null }] : []);

export function receivedIn(received: string, sentWith: (marks: readonly string[]) => readonly Sent[]): readonly Received[] {
  const text = withPlainLines(received);
  const marks = [...new Set(marksIn(text))];
  const unused = new Map((marks.length ? sentWith(marks) : []).map((sent) => [sent.mark, sent]));
  const parts: Received[] = [];
  let from = 0;
  for (const { index, 0: opening, 1: mark = "", 2: place } of text.matchAll(header)) {
    const sent = unused.get(mark);
    const end = text.indexOf(ending, index);
    const isOfRoom = sent !== undefined && isRoomText(sent);
    if (!sent || index < from || end === -1 || isOfRoom !== (place === "room")) continue;
    const body = withoutParts(text.slice(index + opening.length, end), sent);
    if (!isOfRoom && !isSame(body, sent)) continue;
    unused.delete(mark);
    const after = end + ending.length;
    const ofDatabase = sent.kind === "goOn" ? goOnText : sent.text;
    parts.push(...typed(text.slice(from, index)), { text: isOfRoom ? `${opening}${body}${ending}` : ofDatabase, sent });
    from = after;
  }
  return from ? [...parts, ...typed(text.slice(from))] : [{ text: received, sent: null }];
}
