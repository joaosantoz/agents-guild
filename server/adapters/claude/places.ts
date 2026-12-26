import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createPlaces, ending, type Places, type Placing, unlessMissing } from "../lines/places.ts";

export const placingOf = (home: string): Placing => ({ root: join(home, ".claude", "projects"), folderName: (folder) => folder.replace(/[^a-zA-Z0-9]/g, "-") });

export type ClaudePlaces = Places & { readonly placeOf: (folder: string) => Promise<string> };

const failureKeptFor = 60_000;
const idForm = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const isThere = async (path: string) => (await unlessMissing(lstat(path), null)) !== null;

// Null only when no other place has the file. Nobody proved which of two files Claude Code opens, so the app doesn't guess.
async function searchIn(root: string, conversation: string): Promise<string | null> {
  const places = (await unlessMissing(readdir(root, { withFileTypes: true }), [])).filter((entry) => entry.isDirectory());
  const found = await Promise.all(places.map(async ({ name }) => {
    const path = join(root, name, `${conversation}${ending}`);
    const file = await unlessMissing(lstat(path), null);
    return file && { path, isRegular: file.isFile() };
  }));
  const [first, ...others] = found.filter((file) => file !== null);
  if (!first) return null;
  if (others.length || !first.isRegular) throw new Error("It isn't known which file has the conversation");
  return first.path;
}

// Claude Code goes on with a conversation by its id, in any place. A folder that moved leaves its file in the place of the old one.
export function createClaudePlaces(home: string, now: () => number = Date.now): ClaudePlaces {
  const placing = placingOf(home);
  const { placeOf, fileOf: ownFileOf, filesOf: ownFilesOf } = createPlaces(placing);
  const searches = new Map<string, { readonly answer: Promise<string | null>; readonly untilMilliseconds: number }>();

  // The files are read every few seconds, so each answer is kept until an opening looks again.
  // A failure can pass, and a bot that is already on has no opening, so it is kept for a minute.
  function searchOnce(own: string, conversation: string, looksAgain: boolean): Promise<string | null> {
    const known = searches.get(own);
    if (known && !looksAgain && now() < known.untilMilliseconds) return known.answer;
    const answer = searchIn(placing.root, conversation);
    searches.set(own, { answer, untilMilliseconds: Infinity });
    answer.catch(() => searches.get(own)?.answer === answer && searches.set(own, { answer, untilMilliseconds: now() + failureKeptFor }));
    return answer;
  }

  async function fileOf(folder: string, conversation: string, looksAgain = false): Promise<string> {
    const own = await ownFileOf(folder, conversation);
    if (!idForm.test(conversation)) return own;
    if (await isThere(own)) {
      searches.delete(own);
      return own;
    }
    return (await searchOnce(own, conversation, looksAgain)) ?? own;
  }

  return {
    placeOf,
    fileOf,
    filesOf: async (folder, last = null) => {
      const files = await ownFilesOf(folder);
      if (last === null || files.some(({ conversation }) => conversation === last)) return files;
      const path = await fileOf(folder, last);
      return (await isThere(path)) ? [...files, { conversation: last, path }] : files;
    },
  };
}
