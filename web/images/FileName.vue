<script setup lang="ts">
import { computed } from "vue";
import { drawnWidth } from "./drawn-width.ts";
import { shortName } from "./piece.ts";

const { name, isDeleted = false } = defineProps<{ readonly name: string; readonly isDeleted?: boolean }>();

const whole = computed(() => (isDeleted ? `${name} deleted` : name));
const text = computed(() => shortName(whole.value, drawnWidth));
const isCut = computed(() => text.value !== whole.value);
</script>

<template>
  <p class="fileName" :class="{ isCut }" :title="name">{{ text }}</p>
</template>
