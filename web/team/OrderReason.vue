<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from "vue";

defineProps<{ readonly text: string }>();

const isOpen = ref(false);
const isCut = ref(false);
const paragraph = useTemplateRef("paragraph");

function measure(): void {
  const element = paragraph.value;
  if (element && !isOpen.value) isCut.value = element.scrollHeight > element.clientHeight + 1;
}

// The button leaves, so the focus goes to the text that it opened.
async function open(): Promise<void> {
  isOpen.value = true;
  isCut.value = false;
  await nextTick();
  paragraph.value?.focus();
}

const sizes = new ResizeObserver(measure);
onMounted(() => paragraph.value && sizes.observe(paragraph.value));
onUnmounted(() => sizes.disconnect());
</script>

<template>
  <p ref="paragraph" class="orderReason" :class="{ isOpen }" tabindex="-1">{{ text }}</p>
  <button v-if="isCut" type="button" class="link" @click="open">Show all</button>
</template>
