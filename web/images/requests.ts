import type { SavedImage } from "../../contract/images.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { refusedFor, type SaveImage } from "./attached.ts";
import { type ReadImage, type RemoveImage, unseenFor } from "./shown.ts";

const pathOf = (id: string) => `/api/team/images/${id}`;

export function imageRequests(ask: Ask) {
  const save: SaveImage = async (id, blob) => {
    try {
      const response = await ask(pathOf(id), blob);
      if (response.ok) return { kind: "saved", image: (await response.json()) as SavedImage };
      return { kind: "refused", because: refusedFor(((await response.json()) as ErrorAnswer).error.code) };
    } catch {
      return { kind: "refused", because: "noAnswer" };
    }
  };
  return {
    save,
    // Only out of a draft: another tab can have sent it, and then the server keeps it with its message. One that stays
    // because of a lost answer has no message, and takes only space.
    remove: (id: string): void => void ask(`${pathOf(id)}/delete`, { onlyUnsent: true }).catch(() => undefined),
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
  const remove: RemoveImage = async (id) => {
    try {
      const response = await ask(`${pathOf(id)}/delete`, {});
      return response.ok ? null : ((await response.json()) as ErrorAnswer).error.message;
    } catch {
      return "The server didn't answer. It is safe to try again.";
    }
  };
  return { read, remove };
}
