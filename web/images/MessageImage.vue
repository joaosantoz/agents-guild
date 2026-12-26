<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { ShownImage } from "../../contract/images.ts";
import { useArea } from "../files/area.ts";
import { smallSize } from "../files/places.ts";
import { useSentImages } from "./provided.ts";
import { type Unseen, unseenText } from "./shown.ts";

const { image, isAlone, name } = defineProps<{ readonly image: ShownImage; readonly isAlone: boolean; readonly name: string }>();
const emit = defineEmits<{ open: [] }>();

// How far from the view an image is asked for.
const nearView = "400px 0px";
const size = smallSize(image, isAlone);

const { deleted, read, takeTurn } = useSentImages();
const openPlace = useArea();
const root = useTemplateRef("root");
const canvas = useTemplateRef("canvas");
const drawn = shallowRef<ImageBitmap | null>(null);
const unseen = ref<Unseen | null>(image.isDeleted || deleted.value.has(image.id) ? "deleted" : null);
let isNear = false;
let isGone = false;
let isReading = false;

function show(next: Unseen | null): void {
  if (next === unseen.value) return;
  const redraw = () => void (unseen.value = next);
  if (openPlace && root.value) openPlace({ place: root.value, redraw });
  else redraw();
}
watch(() => image.isDeleted || deleted.value.has(image.id), (isDeleted) => isDeleted && show("deleted"));

function free(): void {
  drawn.value?.close();
  drawn.value = null;
}

// Only the points that are seen stay in the memory, and of a GIF only the first picture.
async function shrunk(blob: Blob): Promise<ImageBitmap> {
  const points = Math.min(window.devicePixelRatio, image.width / size.width);
  return createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(size.width * points)), resizeHeight: Math.max(1, Math.round(size.height * points)), resizeQuality: "high" });
}

async function load(): Promise<void> {
  if (!isNear || isGone || drawn.value || unseen.value === "deleted") return;
  const answer = await read(image.id);
  if (isGone) return;
  if (answer.kind !== "read") return show(answer.kind);
  const next = await shrunk(answer.bytes).catch(() => null);
  if (!isNear || isGone) return next?.close();
  if (!next) return show("unreadable");
  drawn.value = next;
  show(null);
}

function ask(): void {
  if (isReading || drawn.value) return;
  isReading = true;
  takeTurn(async () => {
    await load().finally(() => (isReading = false));
  });
}

watch([canvas, drawn], ([element, picture]) => {
  if (!element) return;
  element.width = picture?.width || 1;
  element.height = picture?.height || 1;
  if (picture?.width) element.getContext("2d")?.drawImage(picture, 0, 0);
}, { flush: "post" });

let observer: IntersectionObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  observer = new IntersectionObserver((changes) => {
    isNear = changes.at(-1)?.isIntersecting ?? false;
    if (!isNear) free();
    else if (unseen.value === null) ask();
  }, { root: root.value.closest(".entries"), rootMargin: nearView });
  observer.observe(root.value);
});
onUnmounted(() => {
  isGone = true;
  observer?.disconnect();
  free();
});
</script>

<template>
  <li ref="root" :data-image="image.id">
    <p v-if="unseen" class="unseenImage">{{ unseenText[unseen] }} <button v-if="unseen === 'unreadable'" type="button" class="link" :aria-label="`Try again to read ${name}`" @click="ask">Try again</button></p>
    <button v-else type="button" class="sentImage" :aria-label="`Open ${name}`" :style="{ width: `${size.width}px`, aspectRatio: `${size.width} / ${size.height}` }" @click="emit('open')"><canvas ref="canvas" /></button>
  </li>
</template>
