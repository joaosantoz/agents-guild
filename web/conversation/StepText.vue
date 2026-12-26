<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import { useCopying } from "../copying.ts";
import CommandLine from "../permissions/CommandLine.vue";
import { piecesOfText } from "./steps.ts";

const { text, label, canCopy = false, startsAtEnd = false } = defineProps<{ readonly text: string; readonly label: string; readonly canCopy?: boolean; readonly startsAtEnd?: boolean }>();

const box = useTemplateRef("box");
// A stop of the keyboard only while there is something to scroll.
const canScroll = ref(false);
const pieces = computed(() => piecesOfText(text));
const { result, copy } = useCopying();
const observer = new ResizeObserver(() => {
  if (box.value) canScroll.value = box.value.scrollHeight > box.value.clientHeight + 1;
});

onMounted(() => {
  if (!box.value) return;
  if (startsAtEnd) box.value.scrollTop = box.value.scrollHeight;
  observer.observe(box.value);
});
onUnmounted(() => observer.disconnect());
</script>

<template>
  <div class="stepText" :class="{ canCopy }">
    <pre ref="box" :tabindex="canScroll ? 0 : undefined" :role="canScroll ? 'group' : undefined" :aria-label="canScroll ? label : undefined"><CommandLine :pieces="pieces" /></pre>
    <template v-if="canCopy">
      <button type="button" class="copy" :aria-label="`Copy ${label.toLowerCase()}`" @click="copy(text)">{{ result ?? "Copy" }}</button>
      <span class="hidden" role="status">{{ result }}</span>
    </template>
  </div>
</template>
