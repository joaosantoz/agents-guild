import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { UsageAnswer, UsageFile, UsageFiles } from "../../core/ports/usage.ts";
import { type Fields, fieldsOf, parsed, textOf } from "../lines/fields.ts";
import { type Line, linesAfter, startOfFile } from "../lines/file.ts";
import { timeIn } from "../lines/page.ts";
import { createPlaces, ending, unlessMissing } from "../lines/places.ts";
import { inTurn } from "../lines/turns.ts";
import { countIn, fileAt, isModel, isRead, usageReading } from "../lines/usage.ts";
import { placingOf } from "./places.ts";

const useless = [{ content: `"type":"api-request-blob"` }];
const madeUpModel = "<synthetic>";
function answerIn(line: Fields): UsageAnswer | null {
  const message = fieldsOf(line.message);
  const usage = fieldsOf(message.usage);
  const [id, model, atMilliseconds] = [textOf(message.id), textOf(message.model), timeIn(line)];
  const [input, cacheWritten, cacheRead, output] = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens, usage.output_tokens].map(countIn);
  if (!id || !isModel(model) || atMilliseconds === null) return null;
  if (typeof input !== "number" || typeof cacheWritten !== "number" || typeof cacheRead !== "number" || typeof output !== "number") return null;
  return { id, model, atMilliseconds, tokens: { input, cacheWritten, cacheRead, output } };
}

const isCounted = (line: Fields): boolean => line.type === "assistant" && fieldsOf(line.message).model !== madeUpModel;

function answerOf(text: string): UsageAnswer | "unknownFormat" | null {
  const line = text.includes(`"assistant"`) ? parsed(text) : {};
  return isCounted(line) ? (answerIn(line) ?? "unknownFormat") : null;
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
    isRead,
    read: usageReading(useless, answerOf),
  };
}
