<script setup lang="ts">
import { useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import { offeredTypes } from "./attached.ts";
import type { FieldImages } from "./useImages.ts";

const { images } = defineProps<{ readonly images: FieldImages }>();
const emit = defineEmits<{ added: [] }>();

const chooser = useTemplateRef("chooser");

function chosen(): void {
  const input = chooser.value;
  if (!input) return;
  images.add([...(input.files ?? [])].map((file) => ({ name: file.name, blob: file })));
  // The same file can be chosen again.
  input.value = "";
  emit("added");
}
</script>

<template>
  <!-- It keeps the focus while it adds nothing, so its reason can be read. -->
  <button type="button" class="addImages" aria-label="Add files" :aria-disabled="images.whyNot.value !== null || images.isFixed.value" :title="images.whyNot.value ?? 'Add files'" @click="images.whyNot.value === null && !images.isFixed.value && chooser?.click()"><Icon name="attach" /></button>
  <input ref="chooser" type="file" class="imageChooser" :accept="offeredTypes" multiple hidden @change="chosen">
</template>
