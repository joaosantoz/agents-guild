<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import { type Size, smallSize } from "./places.ts";

const { picture, isAlone } = defineProps<{ readonly picture: Size & { readonly drawn: ImageBitmap | null }; readonly isAlone: boolean; readonly alt: string }>();
const emit = defineEmits<{ open: [anchor: HTMLElement] }>();

const canvas = useTemplateRef("canvas");
const size = computed(() => smallSize(picture, isAlone));

// A canvas has only the first picture of one that moves, and only the points that are seen stay in the memory.
watch([canvas, () => picture.drawn], ([element, drawn]) => {
  if (!element) return;
  // A picture that already left the memory has no width.
  element.width = drawn?.width || 1;
  element.height = drawn?.height || 1;
  if (drawn?.width) element.getContext("2d")?.drawImage(drawn, 0, 0);
}, { flush: "post" });
</script>

<template>
  <!-- The path opens the same picture, so this isn't another stop of the keyboard. -->
  <canvas ref="canvas" class="smallPicture" role="img" tabindex="-1" :aria-label="alt" :style="{ width: `${size.width}px`, aspectRatio: `${size.width} / ${size.height}` }" @click="canvas && emit('open', canvas)" />
</template>
