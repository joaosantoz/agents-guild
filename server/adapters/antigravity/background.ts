import { stat } from "node:fs/promises";
import type { Background, BackgroundReading, BackgroundStep } from "../../core/ports/background.ts";
import type { ModelAndEffort } from "../../core/ports/models.ts";
import { parsed } from "../lines/fields.ts";
import { endOfLines, linesAfter, pointInSameFile, startOfFile } from "../lines/file.ts";
import { pointIn, textFor } from "../lines/page.ts";
import { type Places, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { pairIn } from "./models.ts";

const answer = "PLANNER_RESPONSE";

function usedIn(text: string): ModelAndEffort | null {
  if (!text.includes(answer)) return null;
  const { type, model } = parsed(text);
  return type === answer ? pairIn(model) : null;
}

async function readStep(path: string, from: BackgroundReading): Promise<BackgroundStep> {
  const point = from.position === null ? startOfFile : pointIn(from.position);
  const size = (await unlessMissing(stat(path), null))?.size ?? 0;
  if (size === point?.offset) return { kind: "read", reading: from, hasMore: false };
  return inTurn("background", async () => {
    const part = point && (await linesAfter(path, point, []));
    const end = part && (await pointInSameFile(path, point, part.end));
    if (!part || !end) return { kind: "notKnown" };
    const used = part.lines.reduce<ModelAndEffort | null>((last, { text }) => usedIn(text) ?? last, from.used ?? null);
    return { kind: "read", reading: { ...from, used, position: textFor(end) }, hasMore: part.hasMore };
  });
}

export function createAntigravityBackground({ fileOf, filesOf }: Places): Background {
  return {
    tellsWorks: false,
    endOf: async (folder, conversation) => {
      const point = await unlessMissing(endOfLines(await fileOf(folder, conversation)), null);
      return point && textFor(point);
    },
    read: async (folder, from) => readStep(await fileOf(folder, from.conversation), from),
    createdAfter: async (folder, milliseconds) => {
      const files = await Promise.all((await filesOf(folder)).map(async ({ conversation, path }) => ({ conversation, made: await unlessMissing(stat(path), null) })));
      return files.flatMap(({ conversation, made }) => (made ? [{ conversation, createdAtMilliseconds: made.birthtimeMs || made.ctimeMs }] : [])).filter(({ createdAtMilliseconds }) => createdAtMilliseconds > milliseconds);
    },
  };
}
