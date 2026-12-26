import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Background, BackgroundReading, BackgroundStep, NewConversation, OpenWorks } from "../../core/ports/background.ts";
import type { ModelAndEffort } from "../../core/ports/models.ts";
import { type Fields, fieldsOf, parsed, textOf } from "../lines/fields.ts";
import { endOfLines, linesAfter, pointInSameFile, startOfFile } from "../lines/file.ts";
import { pointIn, textFor } from "../lines/page.ts";
import { ending, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { copyOfRequest, uselessInWorks } from "./long-lines.ts";
import { type ClaudePlaces, createClaudePlaces } from "./places.ts";
import { newsIn, turnAfter } from "./steps.ts";
import { afterLine } from "./works.ts";

const settledMilliseconds = 1000;
const longestModel = 200;
const longestEffort = 20;
const madeUpModel = "<synthetic>";
const telling = [`"tool_use"`, `"toolUseResult"`, "<task-notification>", `"task_status"`];
const needed = [...telling, `"assistant"`, `"user"`, `"call-started"`, `"queued_command"`];

function usedIn(line: Fields): ModelAndEffort | null {
  if (line.type !== "assistant" || line.isSidechain === true) return null;
  const [model, effort] = [textOf(fieldsOf(line.message).model), textOf(line.effort)];
  if (!model || model === madeUpModel || model.length > longestModel) return null;
  return { model, effort: effort && effort.length <= longestEffort ? effort : null };
}

type Read = { readonly text: string; readonly fields: Fields };

const linesIn = (texts: readonly string[]): readonly Read[] => texts.filter((text) => !text.includes(copyOfRequest) && needed.some((content) => text.includes(content))).map((text) => ({ text, fields: parsed(text) }));

function lastUsedIn(lines: readonly Read[]): ModelAndEffort | null {
  for (const { fields } of lines.toReversed()) {
    const found = usedIn(fields);
    if (found) return found;
  }
  return null;
}

const foundIn = (lines: readonly Read[], before: OpenWorks): OpenWorks | null =>
  lines.filter(({ text }) => telling.some((content) => text.includes(content))).reduce<OpenWorks | null>((found, { fields }) => found && afterLine(found, fields), before);

async function readStep(path: string, from: BackgroundReading): Promise<BackgroundStep> {
  const point = from.position === null ? startOfFile : pointIn(from.position);
  const size = (await unlessMissing(stat(path), null))?.size ?? 0;
  if (size === point?.offset) return { kind: "read", reading: from, hasMore: false };
  return inTurn("background", async () => {
    const part = point && (await linesAfter(path, point, uselessInWorks));
    const end = part && (await pointInSameFile(path, point, part.end));
    const lines = linesIn(part?.lines.map(({ text }) => text) ?? []);
    const found = part && foundIn(lines, { calls: from.calls, works: from.works });
    if (!part || !end || !found) return { kind: "notKnown" };
    if (end.offset === point.offset) return { kind: "read", reading: from, hasMore: part.hasMore };
    const fields = lines.map((line) => line.fields);
    const reading = { ...from, ...found, used: lastUsedIn(lines) ?? from.used ?? null, turn: fields.reduce(turnAfter, from.turn ?? null), position: textFor(end) };
    return { kind: "read", reading, hasMore: part.hasMore, ...newsIn(fields) };
  });
}

export function createClaudeBackground(home: string, { placeOf, fileOf }: ClaudePlaces = createClaudePlaces(home)): Background {
  const listed = new Map<string, { readonly changedAt: number; readonly files: readonly NewConversation[] }>();

  async function filesIn(place: string): Promise<readonly NewConversation[]> {
    const changedAt = (await unlessMissing(stat(place), null))?.mtimeMs ?? null;
    if (changedAt === null) return [];
    const known = listed.get(place);
    if (known?.changedAt === changedAt) return known.files;
    const names = (await readdir(place)).filter((name) => name.endsWith(ending));
    const found = await Promise.all(names.map(async (name) => ({ name, made: await unlessMissing(stat(join(place, name)), null) })));
    const files = found.flatMap(({ name, made }) => (made ? [{ conversation: basename(name, ending), createdAtMilliseconds: made.birthtimeMs || made.ctimeMs }] : []));
    if (Date.now() - changedAt > settledMilliseconds) listed.set(place, { changedAt, files });
    return files;
  }

  return {
    endOf: async (folder, conversation) => {
      const point = await unlessMissing(endOfLines(await fileOf(folder, conversation)), null);
      return point && textFor(point);
    },
    read: async (folder, from) => readStep(await fileOf(folder, from.conversation), from),
    createdAfter: async (folder, milliseconds) => (await filesIn(await placeOf(folder))).filter(({ createdAtMilliseconds }) => createdAtMilliseconds > milliseconds),
  };
}
