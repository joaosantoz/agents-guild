import { stat } from "node:fs/promises";
import type { UsageAnswer, UsageFile, UsageStep } from "../../core/ports/usage.ts";
import { type Line, linesAfter, pointInSameFile, startOfFile, type Useless } from "./file.ts";
import { pointIn, textFor } from "./page.ts";
import { unlessMissing } from "./places.ts";
import { inTurn } from "./turns.ts";

// Null is a line without an answer.
export type AnswerOf = (text: string) => UsageAnswer | "unknownFormat" | null;

const longestModel = 200;

export const countIn = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);

export const isModel = (model: string | null): model is string => model !== null && model !== "" && model.length <= longestModel;

function answersIn(lines: readonly Line[], answerOf: AnswerOf): { readonly answers: readonly UsageAnswer[]; readonly unknownAt: number | null } {
  const answers = new Map<string, UsageAnswer>();
  for (const { text, start } of lines) {
    const answer = answerOf(text);
    if (answer === "unknownFormat") return { answers: [...answers.values()], unknownAt: start };
    if (answer && !answers.has(answer.id)) answers.set(answer.id, answer);
  }
  return { answers: [...answers.values()], unknownAt: null };
}

async function readStep(path: string, position: string | null, useless: readonly Useless[], answerOf: AnswerOf): Promise<UsageStep> {
  const known = pointIn(position) ?? startOfFile;
  const partAfterKnown = await linesAfter(path, known, useless);
  const point = partAfterKnown ? known : startOfFile;
  const part = partAfterKnown ?? (await linesAfter(path, point, useless));
  const { answers, unknownAt } = answersIn(part?.lines ?? [], answerOf);
  const end = part && (await pointInSameFile(path, point, unknownAt ?? part.end));
  if (!part || !end) throw new Error("The file changed while it was read");
  const next = part.hasMore ? "more" : "end";
  return { answers, position: textFor(end), bytes: end.offset - point.offset, next: unknownAt === null ? next : "unknownFormat" };
}

export const isRead = ({ size }: UsageFile, position: string | null): boolean => pointIn(position)?.offset === size;

export const usageReading = (useless: readonly Useless[], answerOf: AnswerOf) => (path: string, position: string | null): Promise<UsageStep | null> =>
  unlessMissing(inTurn("background", () => readStep(path, position, useless, answerOf)), null);

export async function fileAt(path: string): Promise<readonly UsageFile[]> {
  const entry = await unlessMissing(stat(path), null);
  return entry?.isFile() ? [{ path, size: entry.size }] : [];
}
