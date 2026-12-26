<script setup lang="ts">
import { computed, ref } from "vue";
import { useCopying } from "./copying.ts";

const { title, text } = defineProps<{ readonly title: string; readonly text: string }>();
const emit = defineEmits<{ discard: [] }>();

const linesShown = 6;
const charactersShown = 600;
const { result, copy } = useCopying();
const isWhole = ref(false);
const short = computed(() => text.split("\n").slice(0, linesShown).join("\n").slice(0, charactersShown));
</script>

<template>
  <div class="unsentText" role="group" :aria-label="title">
    <p>{{ title }}</p>
    <p class="text">{{ isWhole ? text : short }}</p>
    <button v-if="short !== text" type="button" class="link" :aria-expanded="isWhole" @click="isWhole = !isWhole">{{ isWhole ? "Show less" : "Show all" }}</button>
    <div>
      <button type="button" class="small" @click="copy(text)">Copy text</button>
      <button type="button" class="small" @click="emit('discard')">Discard</button>
      <span role="status">{{ result }}</span>
    </div>
  </div>
</template>
