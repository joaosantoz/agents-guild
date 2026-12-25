<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, useTemplateRef } from "vue";
import type { NamedPicture } from "../formatted/pictures.ts";
import { useArea } from "./area.ts";
import { createPlaces, type Shown } from "./places.ts";
import { useFiles } from "./provided.ts";
import SmallPicture from "./SmallPicture.vue";
import { partsOfPath, sizeText } from "./texts.ts";

const { bot, pictures } = defineProps<{ readonly bot: number; readonly pictures: readonly NamedPicture[] }>();
const emit = defineEmits<{ open: [picture: NamedPicture, anchor: HTMLElement] }>();

// How far from the view a picture is asked for.
const nearView = "400px 0px";

const files = useFiles();
const openPlace = useArea();
const root = useTemplateRef("root");
const shown = shallowRef<Shown<ImageBitmap>>({ found: [], isAlone: null });
const themselves = pictures.filter(({ loadsItself }) => loadsItself);
let isGone = false;

const places = createPlaces<ImageBitmap>({
  loads: themselves.map(({ file }) => () => files?.small.load(bot, file.path) ?? Promise.resolve({ kind: "none", canAskAgain: false })),
  others: pictures.length - themselves.length,
  takeTurn: files?.small.takeTurn ?? (() => () => true),
  after: (milliseconds, work) => {
    const timer = setTimeout(work, milliseconds);
    return () => clearTimeout(timer);
  },
  show: (next) => {
    if (isGone) return;
    const redraw = () => void (shown.value = next);
    if (openPlace && root.value) openPlace({ place: root.value, redraw });
    else redraw();
  },
  free: (drawn) => drawn.close(),
});

// Only what has a place: the box of a large one, the box of one that waits for a click, and the picture itself.
const drawn = computed(() => pictures.flatMap((picture, index) => {
  const found = picture.loadsItself ? shown.value.found[index] : { kind: "waits" as const };
  return found && found.kind !== "none" ? [{ picture, found }] : [];
}));

let observer: IntersectionObserver | null = null;
onMounted(() => {
  if (!root.value || !themselves.length) return;
  observer = new IntersectionObserver((changes) => (changes.at(-1)?.isIntersecting ? places.near() : places.far()), { root: root.value.closest(".entries"), rootMargin: nearView });
  observer.observe(root.value);
});
onUnmounted(() => {
  isGone = true;
  observer?.disconnect();
  places.far();
});
</script>

<template>
  <div ref="root" class="pictures" :class="{ isEmpty: !drawn.length }">
    <template v-for="{ picture, found } in drawn" :key="picture.file.path">
      <SmallPicture v-if="found.kind === 'picture'" :picture="found" :is-alone="shown.isAlone ?? false" :alt="picture.alt" @open="(anchor) => emit('open', picture, anchor)" />
      <div v-else class="pictureWaits">
        <p><strong>{{ partsOfPath(picture.file.path).name }}</strong><span v-if="found.kind === 'large'">{{ sizeText(found) }}</span></p>
        <button type="button" class="small" :aria-label="`Show ${picture.file.path}`" @click="emit('open', picture, $event.currentTarget as HTMLElement)">Show</button>
      </div>
    </template>
  </div>
</template>
