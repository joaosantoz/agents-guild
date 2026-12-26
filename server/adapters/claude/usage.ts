import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { UsageAnswer, UsageFile, UsageFiles, UsageStep } from "../../core/ports/usage.ts";
import { type Fields, fieldsOf, parsed, textOf } from "../lines/fields.ts";
import { type Line, linesAfter, pointInSameFile, startOfFile } from "../lines/file.ts";
import { pointIn, textFor, timeIn } from "../lines/page.ts";
import { createPlaces, ending, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { placingOf } from "./places.ts";

const useless = [{ content: `"type":"api-request-blob"` }];
const madeUpModel = "<synthetic>";
const longestModel = 200;

const countIn = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);

function answerIn(line: Fields): UsageAnswer | null {
  const message = fieldsOf(line.message);
  const usage = fieldsOf(message.usage);
  const [id, model, atMilliseconds] = [textOf(message.id), textOf(message.model), timeIn(line)];
  const [input, cacheWritten, cacheRead, output] = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens, usage.output_tokens].map(countIn);
  if (!id || !model || model.length > longestModel || atMilliseconds === null) return null;
  if (typeof input !== "number" || typeof cacheWritten !== "number" || typeof cacheRead !== "number" || typeof output !== "number") return null;
  return { id, model, atMilliseconds, tokens: { input, cacheWritten, cacheRead, output } };
}

const isCounted = (line: Fields): boolean => line.type === "assistant" && fieldsOf(line.message).model !== madeUpModel;

function answersIn(lines: readonly Line[]): { readonly answers: readonly UsageAnswer[]; readonly unknownAt: number | null } {
  const answers = new Map<string, UsageAnswer>();
  for (const { text, start } of lines) {
    const line = text.includes(`"assistant"`) ? parsed(text) : {};
    if (!isCounted(line)) continue;
    const answer = answerIn(line);
    if (!answer) return { answers: [...answers.values()], unknownAt: start };
    if (!answers.has(answer.id)) answers.set(answer.id, answer);
  }
  return { answers: [...answers.values()], unknownAt: null };
}

async function readStep(path: string, position: string | null): Promise<UsageStep> {
  const known = pointIn(position) ?? startOfFile;
  const partAfterKnown = await linesAfter(path, known, useless);
  const point = partAfterKnown ? known : startOfFile;
  const part = partAfterKnown ?? (await linesAfter(path, point, useless));
  const { answers, unknownAt } = answersIn(part?.lines ?? []);
  const end = part && (await pointInSameFile(path, point, unknownAt ?? part.end));
  if (!part || !end) throw new Error("The file changed while it was read");
  const next = part.hasMore ? "more" : "end";
  return { answers, position: textFor(end), bytes: end.offset - point.offset, next: unknownAt === null ? next : "unknownFormat" };
}

const folderIn = (lines: readonly Line[]): string | null => lines.map(({ text }) => (text.includes(`"cwd"`) ? textOf(parsed(text).cwd) : null)).find((folder) => folder !== null) ?? null;

const folderOf = async (path: string): Promise<string | null> => folderIn((await inTurn("background", () => linesAfter(path, startOfFile, useless)))?.lines ?? []);

async function filesIn(place: string): Promise<readonly UsageFile[]> {
  const names = (await unlessMissing(readdir(place), [])).filter((name) => name.endsWith(ending));
  const found = await Promise.all(names.map(async (name) => ({ path: join(place, name), entry: await unlessMissing(stat(join(place, name)), null) })));
  return found.flatMap(({ path, entry }) => (entry?.isFile() ? [{ path, size: entry.size }] : []));
}

const subagentPath = /\/subagents\/[^/]+$/;

async function subagentsOf(conversation: string): Promise<readonly UsageFile[]> {
  return (await filesIn(join(conversation, "subagents"))).map((file) => ({ ...file, of: `${conversation}${ending}` }));
}

async function fileAt(path: string): Promise<readonly UsageFile[]> {
  const entry = await unlessMissing(stat(path), null);
  return entry?.isFile() ? [{ path, size: entry.size }] : [];
}

export function createClaudeUsage(home: string): UsageFiles {
  const { placeOf } = createPlaces(placingOf(home));

  return {
    list: async (folder, known) => {
      const place = await placeOf(folder);
      const entries = await unlessMissing(readdir(place, { withFileTypes: true }), []);
      const conversations = entries.filter((entry) => entry.isDirectory()).map(({ name }) => join(place, name));
      const older = known.filter((path) => !path.startsWith(`${place}/`) && !subagentPath.test(path));
      const found = await Promise.all([filesIn(place), ...conversations.map(subagentsOf), ...older.map(fileAt), ...older.map((path) => subagentsOf(path.slice(0, -ending.length)))]);
      return found.flat();
    },
    isOf: async (folder, path) => {
      const conversation = path.replace(subagentPath, ending);
      return ((await unlessMissing(folderOf(conversation), null)) ?? (await unlessMissing(folderOf(path), null))) === folder;
    },
    isRead: ({ size }, position) => pointIn(position)?.offset === size,
    read: (path, position) => unlessMissing(inTurn("background", () => readStep(path, position)), null),
  };
}
