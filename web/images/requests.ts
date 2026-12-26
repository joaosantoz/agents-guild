import type { AttachedFile, AttachedFileRefusal } from "../../contract/attached-files.ts";
import type { SavedImage } from "../../contract/images.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { type Given, refusedFor, type SaveAnswer, type SavePiece } from "./attached.ts";
import { type SentText, unseenFileFor } from "./sent-files.ts";
import { type ReadImage, type RemoveImage, unseenFor } from "./shown.ts";

const pathOf = (id: string) => `/api/team/images/${id}`;
const filePathOf = (id: string) => `/api/team/files/${id}`;
const isImage = "attached_file_is_image" satisfies AttachedFileRefusal;

export function imageRequests(ask: Ask) {
  const saveIn = async (path: string, given: Given): Promise<SaveAnswer | typeof isImage> => {
    try {
      const response = await ask(path, given.blob);
      if (response.ok) return { kind: "saved", saved: (await response.json()) as SavedImage | AttachedFile };
      const { code } = ((await response.json()) as ErrorAnswer).error;
      return code === isImage ? isImage : { kind: "refused", because: refusedFor(code, given) };
    } catch {
      return { kind: "refused", because: "noAnswer" };
    }
  };
  const save: SavePiece = async (id, given) => {
    const answer = given.isFile ? await saveIn(`${filePathOf(id)}?name=${encodeURIComponent(given.name ?? "file")}`, given) : isImage;
    // The browser doesn't always know that a file is an image. The server does, by its bytes.
    const last = answer === isImage ? await saveIn(pathOf(id), given) : answer;
    return last === isImage ? { kind: "refused", because: "notSaved" } : last;
  };
  return {
    save,
    // Only out of a draft: another tab can have sent it, and then the server keeps it with its message. One that stays
    // because of a lost answer has no message, and takes only space.
    remove: (id: string, isFile: boolean): void => void ask(`${(isFile ? filePathOf : pathOf)(id)}/delete`, { onlyUnsent: true }).catch(() => undefined),
    read: async (id: string): Promise<Blob | null> => {
      try {
        const response = await ask(pathOf(id));
        return response.ok ? await response.blob() : null;
      } catch {
        return null;
      }
    },
  };
}

const removeAt = (ask: Ask, pathFor: (id: string) => string): RemoveImage => async (id) => {
  try {
    const response = await ask(`${pathFor(id)}/delete`, {});
    return response.ok ? null : ((await response.json()) as ErrorAnswer).error.message;
  } catch {
    return "The server didn't answer. It is safe to try again.";
  }
};

export function sentFileRequests(ask: Ask) {
  const read = async (id: string): Promise<SentText> => {
    try {
      const response = await ask(filePathOf(id));
      if (response.ok) return { kind: "text", text: await response.text() };
      return { kind: unseenFileFor(((await response.json()) as ErrorAnswer).error.code) };
    } catch {
      return { kind: "unreadable" };
    }
  };
  return { read, remove: removeAt(ask, filePathOf) };
}

// The images that a message already has.
export function sentImageRequests(ask: Ask) {
  const read = async (id: string): Promise<ReadImage<Blob>> => {
    try {
      const response = await ask(pathOf(id));
      if (response.ok) return { kind: "read", bytes: await response.blob() };
      return { kind: unseenFor(((await response.json()) as ErrorAnswer).error.code) };
    } catch {
      return { kind: "unreadable" };
    }
  };
  return { read, remove: removeAt(ask, pathOf) };
}
