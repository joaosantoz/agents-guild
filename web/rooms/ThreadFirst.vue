<script setup lang="ts">
import { nextTick, onUnmounted, ref, useTemplateRef, watch } from "vue";

// The first message of a thread is cut at six lines, so that the answers are near the top.
const emit = defineEmits<{ whole: [] }>();
const root = useTemplateRef("root");
const isWhole = ref(false);
const isCut = ref(false);

function measure(): void {
  const text = root.value?.querySelector<HTMLElement>(".bubble > :is(.formatted, .text)");
  if (text?.clientHeight && !isWhole.value) isCut.value = text.scrollHeight > text.clientHeight + 1;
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
    <slot />
    <button v-if="isCut && !isWhole" type="button" class="link" @click="showAll">Show all</button>
  </div>
</template>
