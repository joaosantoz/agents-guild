<script setup lang="ts">
import { nextTick, onUnmounted, ref, useTemplateRef, watch } from "vue";

// The first message of a thread is cut at six lines, so that the answers are near the top.
const emit = defineEmits<{ cut: []; whole: [] }>();
const root = useTemplateRef("root");
const isWhole = ref(false);
const isCut = ref(false);

function measure(): void {
  const text = root.value?.querySelector<HTMLElement>(".bubble > :is(.formatted, .text)");
  if (!text?.clientHeight || isWhole.value) return;
  const isLonger = text.scrollHeight > text.clientHeight + 1;
  if (isLonger === isCut.value) return;
  isCut.value = isLonger;
  // The button takes its line only at the next drawing, so what is read is still in its place, and whoever hears this can wait for that drawing.
  emit("cut");
}
const observer = new ResizeObserver(measure);
watch(root, (element) => element && observer.observe(element), { flush: "post" });
onUnmounted(() => observer.disconnect());

async function showAll(): Promise<void> {
  isWhole.value = true;
  await nextTick();
  emit("whole");
}
</script>

<template>
  <div ref="root" class="threadFirst" :class="{ isWhole }">
    <slot :is-cut="isCut && !isWhole" :show-all="showAll" />
  </div>
</template>
