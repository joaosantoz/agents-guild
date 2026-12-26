<script setup lang="ts">
import type { ShownImage } from "../../contract/images.ts";
import type { ShownFile } from "../../contract/attached-files.ts";
import MessageFile from "./MessageFile.vue";
import MessageImage from "./MessageImage.vue";
import { piecesOf } from "./pieces.ts";
import { useSentImages } from "./provided.ts";

const { images = [], files = [], atMilliseconds, whose } = defineProps<{ readonly images?: readonly ShownImage[] | undefined; readonly files?: readonly ShownFile[] | undefined; readonly atMilliseconds: number; readonly whose: string | null }>();

const sent = useSentImages();
const open = (image: ShownImage) => sent.open({ images, atMilliseconds, whose, clicked: image.id }, image);
</script>

<template>
  <ul class="sentImages" :class="{ onlyFiles: !images.length }">
    <template v-for="piece in piecesOf({ images, files })" :key="piece.kind === 'file' ? piece.file.id : piece.image.id">
      <MessageFile v-if="piece.kind === 'file'" :file="piece.file" :at-milliseconds="atMilliseconds" :whose="whose" />
      <MessageImage v-else :image="piece.image" :is-alone="images.length === 1 && !files.length" :name="`image ${piece.index + 1} of ${images.length}`" @open="open(piece.image)" />
    </template>
  </ul>
</template>
