import type { Rest } from "../../core/ports/background.ts";
import { blocksOf, type Fields, fieldsOf, parsed, textIn } from "../lines/fields.ts";
import { endOfLines, linesBefore, pointInSameFile } from "../lines/file.ts";
import { timeIn } from "../lines/page.ts";
import { createPlaces } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { entriesOf } from "./conversations.ts";
import { placingOf } from "./places.ts";

const useless = [`"type":"api-request-blob"`];
const mostRead = 4 * 1024 * 1024;
const command = /^\s*<(?:command-|local-command-)/;

// A thought comes in a line of its own, before the text, and already has the end of the turn.
const isThought = (line: Fields): boolean => line.type === "assistant" && line.isApiErrorMessage !== true && !textIn(blocksOf(fieldsOf(line.message).content));

const isCommand = (line: Fields): boolean => command.test(textIn(blocksOf(fieldsOf(line.message).content)));

async function* linesBack(path: string): AsyncIterable<Fields> {
  const end = await inTurn("background", () => endOfLines(path));
  let point = end;
  while (point.offset > 0 && end.offset - point.offset < mostRead) {
    const known = point;
    const found = await inTurn("background", () => linesBefore(path, known, useless));
    const next = found && (await pointInSameFile(path, known, found.start));
    if (!next) return;
    for (const { text } of found.lines.toReversed()) yield parsed(text);
    point = next;
  }
}

function beginsTurn({ type, operation, attachment }: Fields): boolean {
  return (type === "queue-operation" && operation === "enqueue") || (type === "attachment" && fieldsOf(attachment).type === "queued_command");
}

export function createClaudeRest(home: string): Rest {
  const { fileOf } = createPlaces(placingOf(home));

  return {
    restingSince: async (folder, conversation) => {
      for await (const line of linesBack(await fileOf(folder, conversation))) {
        if (line.isSidechain === true) continue;
        if (beginsTurn(line)) return null;
        if (line.type !== "assistant" && (line.type !== "user" || isCommand(line))) continue;
        return !isThought(line) && entriesOf(line, 0).at(-1)?.kind === "ended" ? timeIn(line) : null;
      }
      return null;
    },

    receivedAfter: async (folder, conversation, milliseconds) => {
      const received: string[] = [];
      for await (const line of linesBack(await fileOf(folder, conversation))) {
        const time = timeIn(line);
        if (time !== null && time < milliseconds) break;
        if (time !== null && !isCommand(line)) received.push(...entriesOf(line, time).flatMap((entry) => (entry.kind === "received" ? [entry.text] : [])));
      }
      return received;
    },
  };
}
