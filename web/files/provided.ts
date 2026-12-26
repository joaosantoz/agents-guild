import { inject, type InjectionKey, provide, shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import { createFiles, type NoteFrom, type PictureFrom, type TextFrom } from "./opening.ts";
import { createTurns, type Found, smallSize, type TakeTurn } from "./places.ts";
import { fileReader, smallReader } from "./requests.ts";

export type OpenedText = TextFrom<HTMLElement>;
export type OpenedPicture = PictureFrom<HTMLElement>;
export type Note = NoteFrom<HTMLElement>;
type SmallOnes = { readonly takeTurn: TakeTurn; readonly load: (bot: number, path: string) => Promise<Found<ImageBitmap>> };
export type Files = ReturnType<typeof createFiles<HTMLElement>> & { readonly small: SmallOnes };

const key: InjectionKey<Files> = Symbol("the files that the messages name");

// Only the points that the page shows stay in the memory, and not the bytes or the whole picture.
async function shrunk(blob: Blob, whole: { readonly width: number; readonly height: number }): Promise<ImageBitmap> {
  const { width, height } = smallSize(whole, true);
  const points = Math.min(window.devicePixelRatio, whole.width / width);
  return createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(width * points)), resizeHeight: Math.max(1, Math.round(height * points)), resizeQuality: "high" });
}

function smallOnes(ask: Ask): SmallOnes {
  const read = smallReader(ask);
  return {
    takeTurn: createTurns(),
    load: async (bot, path) => {
      const answer = await read(bot, path);
      if (answer.kind !== "picture") return answer;
      const { width, height } = answer;
      return shrunk(answer.blob, answer).then((drawn) => ({ kind: "picture", width, height, drawn }) as const, () => ({ kind: "none", canAskAgain: false }) as const);
    },
  };
}

export function provideFiles(ask: Ask, folderOf: (bot: number) => string | null): Files {
  const opening = createFiles<HTMLElement>({
    read: fileReader(ask),
    after: (milliseconds, work) => {
      const timer = setTimeout(work, milliseconds);
      return () => clearTimeout(timer);
    },
    now: Date.now,
    folderOf,
    box: shallowRef,
    choices: lastChoice,
  });
  const files = { ...opening, small: smallOnes(ask) };
  provide(key, files);
  return files;
}

export const useFiles = (): Files | null => inject(key, null);
