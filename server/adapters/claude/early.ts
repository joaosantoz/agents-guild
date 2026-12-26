import type { Conversations, EarlyPlace } from "../../core/ports/conversations.ts";
import { positionOf } from "../lines/conversations.ts";
import { blocksOf, type Fields, fieldsOf, parsed, textIn } from "../lines/fields.ts";
import { readLines } from "../lines/file.ts";
import { timeIn } from "../lines/page.ts";
import type { Places } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { withoutPasteMarks } from "./pasted.ts";

type ReceivedText = (line: Fields) => string;

const notKnown: EarlyPlace = { kind: "notKnown" };
const isLast = ({ kind }: EarlyPlace): boolean => kind === "enteredTurn" || kind === "beganTurn";

// A header in the middle of a text can be a quote, so only the text that begins with it is the message.
const isMessage = (text: string, mark: string): boolean => text.trimStart().startsWith(`<guild id="${mark}"`);

// A line with the mark that isn't one of the known ones says that something happened to the message, and not what.
function afterLineOfMark(line: Fields, mark: string, atMilliseconds: number, receivedText: ReceivedText): EarlyPlace {
  if (line.isSidechain === true) return notKnown;
  if (line.type === "queue-operation") return line.operation === "enqueue" && isMessage(withoutPasteMarks(textIn(blocksOf(line.content))), mark) ? { kind: "waitsInAgent", atMilliseconds } : notKnown;
  if (!isMessage(receivedText(line), mark)) return notKnown;
  return { kind: fieldsOf(line.attachment).type === "queued_command" ? "enteredTurn" : "beganTurn", atMilliseconds };
}

// A `remove` has the text of the message that it takes out of the queue of the agent. A `dequeue` doesn't, so it can be of any of them, and so can a line that can't be read.
function canTakeOut({ type, operation, content }: Fields): boolean {
  if (typeof type !== "string") return true;
  if (type !== "queue-operation" || operation === "enqueue") return false;
  return operation !== "remove" || !textIn(blocksOf(content));
}

function afterLine(before: EarlyPlace, text: string, mark: string, receivedText: ReceivedText): EarlyPlace {
  const hasMark = text.includes(mark);
  if (!hasMark && before.kind !== "waitsInAgent") return before;
  const line = parsed(text);
  if (hasMark) return afterLineOfMark(line, mark, timeIn(line) ?? 0, receivedText);
  return canTakeOut(line) ? notKnown : before;
}

// It reads to the end of the file, from a point before the message was sent. The first line that says where the message went is the last one that matters.
export function createEarlyPlaceOf({ fileOf }: Pick<Places, "fileOf">, receivedText: ReceivedText): NonNullable<Conversations["earlyPlaceOf"]> {
  return async (folder, conversation, mark, position) => {
    const path = await fileOf(folder, conversation);
    let place = notKnown;
    let { offset } = positionOf(position);
    for (;;) {
      const part = await inTurn("queue", () => readLines(path, offset, []));
      // Another file took the place of this one, so what was read is of the older one.
      if (part.startsAgain) place = notKnown;
      for (const text of part.lines) {
        place = afterLine(place, text, mark, receivedText);
        if (isLast(place)) return place;
      }
      offset = part.end;
      if (!part.hasMore) return part.isCut ? notKnown : place;
    }
  };
}
