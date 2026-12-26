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

  const filesOf = async (folder: string): Promise<readonly ConversationFile[]> => {
    const place = await unlessMissing(realpath(folder), folder);
    const history = await unlessMissing(endOf(join(root, "history.jsonl"), longest), "");
    const ids = history.split("\n").map(parsed).flatMap(({ workspace, conversationId }) => (workspace === place ? [textOf(conversationId) ?? ""] : []));
    const files = [...new Set(ids)].filter((id) => idForm.test(id)).map((conversation) => ({ conversation, path: pathOf(conversation) }));
    const present = await Promise.all(files.map(async ({ path }) => (await unlessMissing(stat(path), null)) !== null));
    return files.filter((_file, index) => present[index]);
  };

  return { fileOf, filesOf };
}
