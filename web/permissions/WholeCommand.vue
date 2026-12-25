<script setup lang="ts">
import { computed, onMounted, onUnmounted, useId, useTemplateRef } from "vue";
import { shownCommand } from "./command-text.ts";
import CommandLine from "./CommandLine.vue";

const { command, about } = defineProps<{ readonly command: string; readonly about: string }>();
const emit = defineEmits<{ read: []; below: [lines: number] }>();

const id = useId();
const shown = computed(() => shownCommand(command));
const area = useTemplateRef("area");
const end = useTemplateRef("end");

// The lines go down in order, so a scroll measures only a few of them.
function linesBelow(): number {
  const element = area.value;
  if (!element) return 0;
  const lines = element.querySelectorAll(".commandLine");
  const around = element.closest(".entries")?.getBoundingClientRect().bottom ?? window.innerHeight;
  const bottom = Math.min(element.getBoundingClientRect().bottom, around) + 1;
  let [first, after] = [0, lines.length];
  while (first < after) {
    const middle = Math.floor((first + after) / 2);
    if ((lines[middle]?.getBoundingClientRect().bottom ?? 0) > bottom) after = middle;
    else first = middle + 1;
  }
  return lines.length - first;
}

const count = () => emit("below", linesBelow());

// The end counts only when it is visible in this box, in the conversation and in the window.
const observer = new IntersectionObserver((changes) => {
  if (!changes.some(({ intersectionRatio }) => intersectionRatio >= 0.5)) return count();
  stop();
  emit("read");
}, { threshold: [0, 0.5, 1] });

function stop(): void {
  observer.disconnect();
  document.removeEventListener("scroll", count, { capture: true });
  window.removeEventListener("resize", count);
}

onMounted(() => {
  if (!end.value) return;
  count();
  observer.observe(end.value);
  document.addEventListener("scroll", count, { capture: true, passive: true });
  window.addEventListener("resize", count);
});
onUnmounted(stop);
</script>

<template>
  <div ref="area" class="wholeCommand" tabindex="0" role="region" :aria-label="`Command, ${shown.lines.length} ${shown.lines.length === 1 ? 'line' : 'lines'}`" :aria-describedby="`${about} ${id}`">
    <div v-for="(line, index) in shown.lines" :key="index" class="commandLine" :data-line="index + 1"><code><CommandLine :pieces="line" /></code></div>
    <span ref="end" class="commandEnd" />
  </div>
  <div :id="id"><p v-for="notice in shown.notices" :key="notice" class="aside problem">{{ notice }}</p></div>
</template>
