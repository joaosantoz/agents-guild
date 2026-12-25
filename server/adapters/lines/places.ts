import { realpath } from "node:fs/promises";
import { basename, join } from "node:path";

export type Placing = { readonly root: string; readonly folderName: (folder: string) => string };

export const ending = ".jsonl";
const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

export const unlessMissing = <Value, Other>(work: Promise<Value>, other: Other): Promise<Value | Other> =>
  work.catch((error: unknown) => {
    if (isMissing(error)) return other;
    throw error;
  });

export function createPlaces({ root, folderName }: Placing) {
  const placeOf = async (folder: string) => join(root, folderName(await unlessMissing(realpath(folder), folder)));

  const fileOf = async (folder: string, conversation: string) => {
    if (basename(conversation) !== conversation) throw new Error("The name of the conversation isn't valid");
    return join(await placeOf(folder), `${conversation}${ending}`);
  };

  return { placeOf, fileOf };
}
