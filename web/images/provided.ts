import { inject, type InjectionKey, provide, shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { createTurns } from "../files/places.ts";
import { sentFileRequests, sentImageRequests } from "./requests.ts";
import { createSentFiles } from "./sent-files.ts";
import { createLargeImages, type Large, type Unseen } from "./shown.ts";

export type SentImages = ReturnType<typeof provideImages>;
export type LargeImage = Large<Blob>;
const key: InjectionKey<SentImages> = Symbol("the images of the messages");

export function provideImages(ask: Ask) {
  const requests = sentImageRequests(ask);
  const large = shallowRef<LargeImage | null>(null);
  const deleted = shallowRef<ReadonlySet<string>>(new Set());
  const opening = createLargeImages<Blob>({ ...requests, show: (next) => (large.value = next), showDeleted: (next) => (deleted.value = next) });
  const unseenFiles = shallowRef<ReadonlyMap<string, Unseen>>(new Map());
  const files = createSentFiles({ ...sentFileRequests(ask), show: (next) => (unseenFiles.value = next) });
  const images = { ...opening, files, unseenFiles, large, deleted, read: requests.read, takeTurn: createTurns() };
  provide(key, images);
  return images;
}

export function useSentImages(): SentImages {
  const images = inject(key);
  if (!images) throw new Error("Nothing gives the images of the messages.");
  return images;
}
