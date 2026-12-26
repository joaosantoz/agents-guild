<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import type { FieldImages } from "./useImages.ts";

const { images } = defineProps<{ readonly images: FieldImages }>();
const emit = defineEmits<{ toField: [] }>();

const row = useTemplateRef("row");

async function remove(id: string, index: number): Promise<void> {
  images.remove(id);
  await nextTick();
  const next = row.value?.querySelectorAll("button")[index];
  if (next) next.focus();
  else emit("toField");
}
</script>

<template>
  <ul v-if="images.shown.value.length" ref="row" class="imagesToSend" aria-label="Images to send">
    <li v-for="({ id, isSaved, url }, index) in images.shown.value" :key="id" :class="{ isSaving: !isSaved }">
      <img v-if="url" :src="url" :alt="`Image ${index + 1} of ${images.shown.value.length}${isSaved ? '' : ', being saved'}`">
      <span v-else class="noImage" role="img" :aria-label="`Image ${index + 1} of ${images.shown.value.length}`" />
      <button v-if="!images.isFixed.value" type="button" :aria-label="`Remove image ${index + 1} of ${images.shown.value.length}`" title="Remove" @click="remove(id, index)"><Icon name="close" /></button>
    </li>
  </ul>
</template>
