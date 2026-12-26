<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import FileName from "./FileName.vue";
import type { FieldImages } from "./useImages.ts";

const { images } = defineProps<{ readonly images: FieldImages }>();
const emit = defineEmits<{ toField: [] }>();

const row = useTemplateRef("row");
const nameOf = (index: number): string => images.shown.value[index]?.file?.name ?? `image ${index + 1} of ${images.shown.value.length}`;

async function remove(id: string, index: number): Promise<void> {
  images.remove(id);
  await nextTick();
  const next = row.value?.querySelectorAll("button")[index];
  if (next) next.focus();
  else emit("toField");
}
</script>

<template>
  <ul v-if="images.shown.value.length" ref="row" class="imagesToSend" aria-label="Files to send">
    <li v-for="({ id, isSaved, url, file }, index) in images.shown.value" :key="id" :class="{ isSaving: !isSaved, filePiece: file }">
      <template v-if="file">
        <FileName :name="file.name" />
        <p class="fileKind">{{ file.details }}<span v-if="!isSaved" class="hidden">, being saved</span></p>
      </template>
      <img v-else-if="url" :src="url" :alt="`Image ${index + 1} of ${images.shown.value.length}${isSaved ? '' : ', being saved'}`">
      <span v-else class="noImage" role="img" :aria-label="`Image ${index + 1} of ${images.shown.value.length}`" />
      <button v-if="!images.isFixed.value" type="button" :aria-label="`Remove ${nameOf(index)}`" title="Remove" @click="remove(id, index)"><Icon name="close" /></button>
    </li>
  </ul>
</template>
