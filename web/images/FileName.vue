<script setup lang="ts">
import { computed } from "vue";
import { drawnWidth } from "./drawn-width.ts";
import { shortName } from "./piece.ts";

// `end` is said after the name, such as " deleted".
const { name, end = "" } = defineProps<{ readonly name: string; readonly end?: string }>();

const text = computed(() => shortName(name, (short) => drawnWidth(`${short}${end}`)));
</script>

<template>
  <span class="fileName" :class="{ isCut: text !== name }" :title="name">{{ text }}{{ end }}</span>
</template>
