import { inject, type InjectionKey, provide, shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import { createFiles, type NoteFrom, type PictureFrom, type TextFrom } from "./opening.ts";
import { fileReader } from "./requests.ts";

export type OpenedText = TextFrom<HTMLElement>;
export type OpenedPicture = PictureFrom<HTMLElement>;
export type Note = NoteFrom<HTMLElement>;
export type Files = ReturnType<typeof createFiles<HTMLElement>>;

const key: InjectionKey<Files> = Symbol("the files that the messages name");

export function provideFiles(ask: Ask): Files {
  const files = createFiles<HTMLElement>({
    read: fileReader(ask),
    after: (milliseconds, work) => {
      const timer = setTimeout(work, milliseconds);
      return () => clearTimeout(timer);
    },
    now: Date.now,
    box: shallowRef,
    choices: lastChoice,
  });
  provide(key, files);
  return files;
}

export const useFiles = (): Files | null => inject(key, null);
