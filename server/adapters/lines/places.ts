import { readdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import { isUnreachable } from "../../core/ports/folders.ts";

export type Placing = { readonly root: string; readonly folderName: (folder: string) => string };

export type ConversationFile = { readonly conversation: string; readonly path: string };

// Where an agent keeps the conversations of a folder. The last one of the bot can be in another place.
export interface Places {
  fileOf(folder: string, conversation: string, looksAgain?: boolean): Promise<string>;
  filesOf(folder: string, last?: string | null): Promise<readonly ConversationFile[]>;
}

export const ending = ".jsonl";
const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

export const unlessMissing = <Value, Other>(work: Promise<Value>, other: Other): Promise<Value | Other> =>
  work.catch((error: unknown) => {
    if (isMissing(error)) return other;
    throw error;
  });

// A folder that isn't there, or that can't be reached, has the conversations of its path as it is written.
export const realOf = (folder: string) =>
  unlessMissing(realpath(folder), folder).catch((error: unknown) => {
    if (isUnreachable(error)) return folder;
    throw error;
  });

export function createPlaces({ root, folderName }: Placing) {
  const placeOf = async (folder: string) => join(root, folderName(await realOf(folder)));

  const fileOf = async (folder: string, conversation: string) => {
    if (basename(conversation) !== conversation) throw new Error("The name of the conversation isn't valid");
    return join(await placeOf(folder), `${conversation}${ending}`);
  };

  const filesOf = async (folder: string): Promise<readonly ConversationFile[]> => {
    const place = await placeOf(folder);
    const names = await unlessMissing(readdir(place), []);
    return names.filter((name) => name.endsWith(ending)).map((name) => ({ conversation: basename(name, ending), path: join(place, name) }));
  };

  return { placeOf, fileOf, filesOf };
}
