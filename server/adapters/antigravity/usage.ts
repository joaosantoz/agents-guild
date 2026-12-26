import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { UsageAnswer, UsageFile, UsageFiles } from "../../core/ports/usage.ts";
import { type Fields, parsed, textOf } from "../lines/fields.ts";
import { timeOfText } from "../lines/page.ts";
import { type Places, unlessMissing } from "../lines/places.ts";
import { countIn, fileAt, isModel, isRead, usageReading } from "../lines/usage.ts";
import { createAntigravityPlaces } from "./places.ts";

const answerType = "PLANNER_RESPONSE";
// The program compacts a conversation without telling the model.
const compactType = "CHECKPOINT";
const modelNotTold = "not known";
const idForm = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const hasTokens = ({ input_tokens, output_tokens, cache_read_tokens }: Fields): boolean => [input_tokens, output_tokens, cache_read_tokens].some((value) => value !== undefined);

function answerIn(line: Fields): UsageAnswer | null {
  const [id, atMilliseconds] = [textOf(line.response_id), timeOfText(line.created_at)];
  const model = line.type === compactType && line.model === undefined ? modelNotTold : textOf(line.model);
  const [input, cacheRead, output] = [line.input_tokens, line.cache_read_tokens, line.output_tokens].map(countIn);
  if (!id || !isModel(model) || atMilliseconds === null) return null;
  if (typeof input !== "number" || typeof cacheRead !== "number" || typeof output !== "number") return null;
  return { id, model, atMilliseconds, tokens: { input, cacheWritten: 0, cacheRead, output, writtenNotTold: true } };
}

function answerOf(text: string): UsageAnswer | "unknownFormat" | null {
  const line = text.includes(answerType) || text.includes(compactType) ? parsed(text) : {};
  if (line.type !== answerType && line.type !== compactType) return null;
  // The same step is written again when it ends.
  if (line.status === "RUNNING") return null;
  // The id comes with the tokens. Without both, the service told nothing, and with only the id the names of the tokens changed.
  if (!hasTokens(line) && line.response_id === undefined) return null;
  return answerIn(line) ?? "unknownFormat";
}

export function createAntigravityUsage(home: string, { fileOf, filesOf }: Places = createAntigravityPlaces(home)): UsageFiles {
  // Each subagent has a conversation of its own, which only the one that started it names.
  async function subagentsOf(folder: string, path: string, of: string, seen: Set<string>): Promise<readonly UsageFile[]> {
    const names = await unlessMissing(readdir(join(dirname(dirname(path)), "subagents")), []);
    const ids = names.map((name) => basename(name, ".json")).filter((id) => idForm.test(id));
    const found = await Promise.all(ids.map(async (id) => {
      const own = await fileOf(folder, id);
      if (seen.has(own)) return [];
      seen.add(own);
      return [...(await fileAt(own)).map((file) => ({ ...file, of })), ...(await subagentsOf(folder, own, of, seen))];
    }));
    return found.flat();
  }

  // What the last listing of each folder found without the known files, so that a reading lists a folder once.
  const listed = new Map<string, ReadonlySet<string>>();

  const list: UsageFiles["list"] = async (folder, known) => {
    const present = (await filesOf(folder)).map(({ path }) => path);
    // The history has only the last messages, and a bot may have changed its folder.
    const paths = [...new Set([...present, ...known])];
    const seen = new Set(paths);
    const found = await Promise.all(paths.map(async (path) => [...(await fileAt(path)), ...(await subagentsOf(folder, path, path, seen))]));
    const files = found.flat();
    const here = new Set(present);
    listed.set(folder, new Set(files.filter(({ path, of }) => here.has(of ?? path)).map(({ path }) => path)));
    return files;
  };

  return {
    list,
    isOf: async (folder, path) => {
      if (!listed.has(folder)) await list(folder, []);
      return listed.get(folder)?.has(path) ?? false;
    },
    isRead,
    read: usageReading([], answerOf),
  };
}
