import { computed, onUnmounted, ref, shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { type Attached, createAttached, type DraftImage, type Given, savedOf } from "./attached.ts";
import { imageRequests } from "./requests.ts";
import type { Seeing } from "./seeing.ts";
import { mostImages } from "../../contract/images.ts";

type Options = {
  readonly ask: Ask;
  readonly first: readonly DraftImage[];
  readonly isConnected: () => boolean;
  // While a message is being saved, or nobody knows if it was, its images don't change.
  readonly isFixed: () => boolean;
  readonly seeing: () => Seeing;
  readonly keep: (images: readonly DraftImage[]) => void;
};

export type FieldImages = ReturnType<typeof useImages>;

// The images in the field of a message.
export function useImages({ ask, first, isConnected, isFixed, seeing, keep }: Options) {
  const requests = imageRequests(ask);
  const images = shallowRef<readonly Attached[]>(first.map((saved) => ({ id: saved.id, blob: null, saved })));
  const notAdded = ref("");
  const cannot = ref("");
  const said = ref("");
  const urls = shallowRef<ReadonlyMap<string, string>>(new Map());
  let isGone = false;

  function draw(id: string, blob: Blob): void {
    if (isGone || urls.value.has(id)) return;
    urls.value = new Map([...urls.value, [id, URL.createObjectURL(blob)]]);
  }

  function show(next: readonly Attached[], problem: string, hasChanged: boolean): void {
    images.value = next;
    notAdded.value = problem;
    next.forEach(({ id, blob }) => blob && draw(id, blob));
    const stays = new Set(next.map(({ id }) => id));
    [...urls.value].filter(([id]) => !stays.has(id)).forEach(([, url]) => URL.revokeObjectURL(url));
    urls.value = new Map([...urls.value].filter(([id]) => stays.has(id)));
    if (hasChanged) keep(savedOf(next));
  }

  const attached = createAttached({ first, newId: () => crypto.randomUUID(), isConnected, save: requests.save, remove: requests.remove, show });

  async function readKept(): Promise<void> {
    for (const { id } of first) {
      const blob = await requests.read(id);
      if (blob && images.value.some((one) => one.id === id)) draw(id, blob);
    }
  }
  void readKept();
  onUnmounted(() => {
    isGone = true;
    urls.value.forEach((url) => URL.revokeObjectURL(url));
  });

  const isFull = computed(() => images.value.length >= mostImages);
  const has = computed(() => images.value.length > 0);
  const isSaving = computed(() => images.value.some(({ saved }) => !saved));

  return {
    shown: computed(() => images.value.map(({ id, saved }) => ({ id, isSaved: saved !== null, url: urls.value.get(id) ?? "" }))),
    has,
    said,
    isFixed: computed(isFixed),
    // With this text, the button adds nothing.
    whyNot: computed(() => {
      if (!isConnected()) return "Nothing is added until the connection is back";
      return seeing().blocked ?? (isFull.value ? `A message can have ${mostImages} images` : null);
    }),
    problem: computed(() => (has.value && seeing().blocked) || cannot.value || notAdded.value),
    note: computed(() => (has.value ? (seeing().held ?? seeing().note) : null)),
    canSend: computed(() => !isSaving.value && (!has.value || (!seeing().blocked && !seeing().held))),
    add: (files: readonly Given[]): boolean => {
      if (isFixed() || !files.length) return false;
      cannot.value = seeing().blocked ?? "";
      if (cannot.value) return false;
      const count = attached.add(files);
      said.value = count ? `${count} ${count === 1 ? "image" : "images"} added` : "";
      return count > 0;
    },
    remove: (id: string): void => {
      said.value = "";
      attached.remove(id);
    },
    name: (): void => {
      cannot.value = "";
      said.value = "";
      attached.name();
    },
    forget: attached.forget,
  };
}
