import { computed, onUnmounted, ref, shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { type Attached, createAttached, type DraftPiece, type Given, isFileOf, isImageType, keptPiece, type NotAdded, savedOf } from "./attached.ts";
import { kindText, sizeText } from "./piece.ts";
import { imageRequests } from "./requests.ts";
import type { Seeing } from "./seeing.ts";
import { mostImages } from "../../contract/images.ts";

type Options = {
  readonly ask: Ask;
  readonly first: readonly DraftPiece[];
  readonly isConnected: () => boolean;
  // While a message is being saved, or nobody knows if it was, its images don't change.
  readonly isFixed: () => boolean;
  readonly seeing: () => Seeing;
  readonly keep: (images: readonly DraftPiece[]) => void;
};

const fileOf = ({ name, blob, saved }: Attached) => {
  const file = saved && isFileOf(saved) ? saved : null;
  const whole = file?.name ?? name ?? "file";
  const type = file?.type ?? (blob?.type === "application/pdf" ? "application/pdf" : "text/plain");
  return { name: whole, details: `${kindText(whole, type)} · ${sizeText(file?.bytes ?? blob?.size ?? 0)}` };
};

export type FieldImages = ReturnType<typeof useImages>;

// The images in the field of a message.
export function useImages({ ask, first, isConnected, isFixed, seeing, keep }: Options) {
  const requests = imageRequests(ask);
  const images = shallowRef<readonly Attached[]>(first.map(keptPiece));
  const notAdded = shallowRef<NotAdded>({ text: "", each: [] });
  const cannot = ref("");
  const said = ref("");
  const urls = shallowRef<ReadonlyMap<string, string>>(new Map());
  let isGone = false;

  function draw(id: string, blob: Blob): void {
    if (isGone || urls.value.has(id)) return;
    urls.value = new Map([...urls.value, [id, URL.createObjectURL(blob)]]);
  }

  function show(next: readonly Attached[], problem: NotAdded, hasChanged: boolean): void {
    images.value = next;
    notAdded.value = problem;
    next.forEach(({ id, blob, isFile }) => blob && !isFile && draw(id, blob));
    const stays = new Set(next.map(({ id }) => id));
    [...urls.value].filter(([id]) => !stays.has(id)).forEach(([, url]) => URL.revokeObjectURL(url));
    urls.value = new Map([...urls.value].filter(([id]) => stays.has(id)));
    if (hasChanged) keep(savedOf(next));
  }

  const attached = createAttached({ first, newId: () => crypto.randomUUID(), isConnected, save: requests.save, remove: requests.remove, show });

  async function readKept(): Promise<void> {
    for (const { id } of first.map(keptPiece).filter(({ isFile }) => !isFile)) {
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
  const hasFile = computed(() => images.value.some(({ isFile }) => isFile));
  const blockedNow = computed(() => (has.value && seeing().blocked) || (hasFile.value && seeing().filesBlocked) || "");
  const heldNow = computed(() => (has.value && seeing().held) || (hasFile.value && seeing().filesHeld) || null);
  const isSaving = computed(() => images.value.some(({ saved }) => !saved));

  return {
    shown: computed(() => images.value.map((one) => ({ id: one.id, isSaved: one.saved !== null, url: urls.value.get(one.id) ?? "", file: one.isFile ? fileOf(one) : null }))),
    has,
    said,
    isFixed: computed(isFixed),
    // With this text, the button adds nothing.
    whyNot: computed(() => {
      if (!isConnected()) return "Nothing is added until the connection is back";
      return seeing().blocked ?? (isFull.value ? `A message can have ${mostImages} files` : null);
    }),
    problem: computed(() => blockedNow.value || cannot.value || notAdded.value.text),
    each: computed(() => (blockedNow.value || cannot.value ? [] : notAdded.value.each)),
    note: computed(() => heldNow.value ?? (images.value.some(({ isFile }) => !isFile) ? seeing().note : null)),
    canSend: computed(() => !isSaving.value && !blockedNow.value && !heldNow.value),
    add: (files: readonly Given[]): boolean => {
      if (isFixed() || !files.length) return false;
      const { blocked, filesBlocked } = seeing();
      const isTaken = ({ blob, isFolder }: Given) => !blocked && (!filesBlocked || isFolder || isImageType(blob.type));
      const taken = files.filter(isTaken);
      cannot.value = taken.length < files.length ? (blocked ?? filesBlocked ?? "") : "";
      const count = attached.add(taken);
      const word = taken.every(({ blob }) => isImageType(blob.type)) ? "image" : "file";
      said.value = count ? `${count} ${word}${count === 1 ? "" : "s"} added` : "";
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
