import { open, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { parsed, textOf } from "../lines/fields.ts";
import { type ConversationFile, type Places, unlessMissing } from "../lines/places.ts";

const longestHistory = 8 * 1024 * 1024;
const idForm = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function endOf(path: string, longest: number): Promise<string> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - longest);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
    const text = buffer.toString("utf8", 0, bytesRead);
    return start === 0 ? text : text.slice(text.indexOf("\n") + 1);
  } finally {
    await file.close();
  }
}

// Antigravity keeps each conversation in a folder with its id. Only the history of the messages says in which folder it was.
export function createAntigravityPlaces(home: string, longest = longestHistory): Places {
  const root = join(home, ".gemini", "antigravity-cli");
  const pathOf = (conversation: string) => join(root, "brain", conversation, ".system_generated", "logs", "transcript_full.jsonl");

  const fileOf = async (_folder: string, conversation: string) => {
    if (!idForm.test(conversation)) throw new Error("The name of the conversation isn't valid");
    return pathOf(conversation);
  };

  // The history is read again only when it changed, because the server looks for a new conversation each second.
  let known: { readonly mark: string; readonly ids: Promise<ReadonlyMap<string, readonly string[]>> } | null = null;

  async function idsByFolder(path: string): Promise<ReadonlyMap<string, readonly string[]>> {
    const ids = new Map<string, Set<string>>();
    (await unlessMissing(endOf(path, longest), "")).split("\n").map(parsed).forEach(({ workspace, conversationId }) => {
      const [place, id] = [textOf(workspace), textOf(conversationId) ?? ""];
      if (place !== null && idForm.test(id)) ids.set(place, (ids.get(place) ?? new Set()).add(id));
    });
    return new Map([...ids].map(([place, found]) => [place, [...found]]));
  }

  async function idsIn(place: string): Promise<readonly string[]> {
    const path = join(root, "history.jsonl");
    const found = await unlessMissing(stat(path), null);
    if (!found) return [];
    const mark = `${found.ino}:${found.size}:${found.mtimeMs}`;
    const used = known?.mark === mark ? known : { mark, ids: idsByFolder(path) };
    known = used;
    try {
      return (await used.ids).get(place) ?? [];
    } catch (error) {
      if (known === used) known = null;
      throw error;
    }
  }

  const filesOf = async (folder: string): Promise<readonly ConversationFile[]> => {
    const ids = await idsIn(await unlessMissing(realpath(folder), folder));
    const files = ids.map((conversation) => ({ conversation, path: pathOf(conversation) }));
    const present = await Promise.all(files.map(async ({ path }) => (await unlessMissing(stat(path), null)) !== null));
    return files.filter((_file, index) => present[index]);
  };

  return { fileOf, filesOf };
}
