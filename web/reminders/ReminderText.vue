<script setup lang="ts">
import { onMounted, onUnmounted, ref, useTemplateRef } from "vue";

// A text of a bot, so nothing in it is a link.
defineProps<{ readonly text: string }>();

const words = useTemplateRef("words");
const isCut = ref(false);
const isWhole = ref(false);
const look = (): void => {
  const { value: element } = words;
  if (element && !isWhole.value) isCut.value = element.scrollHeight > element.clientHeight + 1;
};
const observer = new ResizeObserver(look);
onMounted(() => {
  look();
  if (words.value) observer.observe(words.value);
});
onUnmounted(() => observer.disconnect());
</script>

<template>
  <p ref="words" class="details reminderText" :class="{ isWhole }">{{ text }}</p>
  <button v-if="isCut" type="button" class="link" :aria-expanded="isWhole" @click="isWhole = !isWhole">{{ isWhole ? "Show less" : "Show all" }}</button>
</template>
