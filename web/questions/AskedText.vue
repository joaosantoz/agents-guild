<script setup lang="ts">
import { computed } from "vue";
import CommandLine from "../permissions/CommandLine.vue";
import { shownText } from "./text.ts";

const { text } = defineProps<{ readonly text: string }>();
const pieces = computed(() => shownText(text));
</script>

<template>
  <span class="askedText" dir="auto"><CommandLine :pieces="pieces" /></span>
</template>
