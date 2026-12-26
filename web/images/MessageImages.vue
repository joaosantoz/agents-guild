<script setup lang="ts">
import type { ShownImage } from "../../contract/images.ts";
import MessageImage from "./MessageImage.vue";
import { useSentImages } from "./provided.ts";

const { images, atMilliseconds, whose } = defineProps<{ readonly images: readonly ShownImage[]; readonly atMilliseconds: number; readonly whose: string | null }>();

const sent = useSentImages();
const open = (image: ShownImage) => sent.open({ images, atMilliseconds, whose, clicked: image.id }, image);
</script>

<template>
  <ul class="sentImages">
    <MessageImage v-for="(image, index) in images" :key="image.id" :image="image" :is-alone="images.length === 1" :name="`image ${index + 1} of ${images.length}`" @open="open(image)" />
  </ul>
</template>
