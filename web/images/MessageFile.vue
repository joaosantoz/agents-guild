<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from "vue";
import type { ShownFile } from "../../contract/attached-files.ts";
import { useFiles } from "../files/provided.ts";
import FileName from "./FileName.vue";
import { kindText, sizeText } from "./piece.ts";
import { useSentImages } from "./provided.ts";
import { pdfText, unseenEnd } from "./sent-files.ts";

const { file, atMilliseconds, whose } = defineProps<{ readonly file: ShownFile; readonly atMilliseconds: number; readonly whose: string | null }>();

const { files: sent, unseenFiles } = useSentImages();
const opening = useFiles();
const root = useTemplateRef("root");
const unseen = computed(() => (file.isDeleted ? "deleted" : (unseenFiles.value.get(file.id) ?? null)));
const kind = computed(() => kindText(file.name, file.type));
const size = computed(() => sizeText(file.bytes));

async function open({ currentTarget }: MouseEvent): Promise<void> {
  if (!opening || !(currentTarget instanceof HTMLElement)) return;
  const asked = { id: file.id, name: file.name, atMilliseconds, whose };
  if (file.type === "application/pdf") return opening.tell(currentTarget, pdfText, asked);
  const hadFocus = document.activeElement === currentTarget;
  await opening.openSent(asked, currentTarget, sent.read);
  await nextTick();
  // The button that was pressed left, because the file can't be seen.
  if (!hadFocus || currentTarget.isConnected || document.activeElement !== document.body) return;
  (root.value?.querySelector("button") ?? root.value)?.focus({ preventScroll: true });
}
</script>

<template>
  <li ref="root" :data-image="file.id" :tabindex="unseen ? -1 : undefined">
    <div v-if="unseen" class="filePiece isUnseen">
      <FileName :name="file.name" :end="unseenEnd(unseen)" />
      <button v-if="unseen === 'unreadable'" type="button" class="link" :aria-label="`Try again to open ${file.name}`" @click="open">Try again</button>
    </div>
    <button v-else type="button" class="filePiece" :aria-label="`Open ${file.name}, ${kind}, ${size}`" @click="open">
      <FileName :name="file.name" />
      <span class="fileKind">{{ kind }} · {{ size }}</span>
    </button>
  </li>
</template>
