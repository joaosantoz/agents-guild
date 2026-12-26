<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { Ask } from "../connection.ts";
import AddImages from "../images/AddImages.vue";
import ImagesToSend from "../images/ImagesToSend.vue";
import { isImageType } from "../images/attached.ts";
import { isOnlyNames } from "../images/piece.ts";
import { filesIn } from "../images/useDrop.ts";
import type { FieldImages } from "../images/useImages.ts";
import Icon from "../Icon.vue";
import { isTouch, sendsWith, sendTitle } from "./enter.ts";
import type { SuggestedProject } from "./model.ts";
import SuggestingField from "./SuggestingField.vue";

const { canSend, sendText = "Send", longest = undefined, images = undefined } = defineProps<{ readonly value: string; readonly project: SuggestedProject; readonly ask: Ask; readonly name: string; readonly placeholder: string; readonly canSend: boolean; readonly isFixed?: boolean; readonly sendText?: string; readonly longest?: number; readonly images?: FieldImages }>();
const emit = defineEmits<{ write: [text: string]; send: [] }>();

const onTouch = isTouch(window);
const field = useTemplateRef("field");

function press(event: KeyboardEvent): void {
  if (!sendsWith(event, onTouch)) return;
  event.preventDefault();
  if (canSend) emit("send");
}

// A text comes with a picture of itself when it is copied from some programs, and only the text enters. A file comes with its name or path.
function paste(event: ClipboardEvent): void {
  const { clipboardData } = event;
  if (!images || !clipboardData?.files.length) return;
  const files = filesIn(clipboardData);
  const text = clipboardData.getData("text/plain");
  const names = files.map(({ name }) => name ?? "");
  if (text && !isOnlyNames(text, names)) return;
  event.preventDefault();
  // The browser gives a name of its own to an image that has none.
  images.add(files.map((file) => (text || !isImageType(file.blob.type) ? file : { ...file, name: null })));
}
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <div class="write" :class="{ withImages: images }">
    <template v-if="images">
      <p class="hidden" role="status">{{ images.said.value }}</p>
      <ImagesToSend :images="images" @to-field="field?.focus()" />
      <AddImages :images="images" @added="field?.focus()" />
    </template>
    <SuggestingField ref="field" :value="value" :project="project" :ask="ask" rows="1" :maxlength="longest" :aria-label="name" :placeholder="placeholder" :readonly="isFixed" @input="emit('write', ($event.target as HTMLTextAreaElement).value)" @keydown="press" @paste="paste" />
    <button type="submit" class="send" :title="sendTitle(onTouch)" :aria-label="sendText" :disabled="!canSend"><Icon name="send" /></button>
  </div>
</template>
