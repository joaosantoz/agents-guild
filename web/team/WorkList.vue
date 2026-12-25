<script setup lang="ts">
import type { WorkLine } from "./background.ts";

defineProps<{ readonly lines: readonly WorkLine[] }>();
</script>

<template>
  <ul class="works">
    <li v-for="(line, index) in lines" :key="index">
      <span class="name">{{ line.name }}</span>
      <span class="since">{{ line.since }}</span>
    </li>
  </ul>
</template>
