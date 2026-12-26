import type { FileOpener, Opening } from "../ports/file-opener.ts";
import type { FileProblem, FileStarts } from "../ports/files.ts";
import { createPlaceOf, type FoldersOptions, type PlaceRefusal, type SearchedFolders } from "./files.ts";
import { hasItsKind, isOpenedKind, lengthOfStart } from "./opened-kinds.ts";

export type OpenedOutside = { readonly kind: "opened"; readonly path: string } | { readonly kind: FileProblem | PlaceRefusal | Exclude<Opening, "opened"> | "kindNotOpened" | "kindDifferent" | "cannotOpenHere" };
export type OpenOutside = (bot: number, path: string, folders: SearchedFolders) => Promise<OpenedOutside>;

export type OpenOutsideOptions = FoldersOptions & {
  readonly files: FileStarts;
  // Null when this server has no screen of the user.
  readonly opener: FileOpener | null;
  readonly now: () => number;
};

// A double click sends two requests.
export const sameClickMilliseconds = 1000;

export function createOpenOutside({ files, opener, now, ...options }: OpenOutsideOptions): OpenOutside {
  const placeOf = createPlaceOf(options);
  const recent = new Map<string, { readonly at: number; readonly opening: Promise<Opening> }>();

  function openOnce(open: FileOpener["open"], realPath: string): Promise<Opening> {
    recent.forEach(({ at }, path) => {
      if (now() - at >= sameClickMilliseconds) recent.delete(path);
    });
    const opening = recent.get(realPath)?.opening ?? open(realPath);
    if (!recent.has(realPath)) recent.set(realPath, { at: now(), opening });
    return opening;
  }

  return async (bot, path, folders) => {
    const place = placeOf(bot, path, folders);
    if (place.kind !== "place") return place;
    if (!opener) return { kind: "cannotOpenHere" };
    const file = await files.start(place.folder, place.path, lengthOfStart, (real) => place.closedNow(real) ?? (isOpenedKind(real) ? null : "kindNotOpened"));
    if (file.kind !== "started") return file;
    if (!hasItsKind(file.path, file.start)) return { kind: "kindDifferent" };
    const opening = await openOnce(opener.open, file.path);
    return opening === "opened" ? { kind: "opened", path: file.path } : { kind: opening };
  };
}
