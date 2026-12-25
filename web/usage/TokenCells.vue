<script setup lang="ts">
import type { Cell } from "./table.ts";

defineProps<{ readonly cells: readonly Cell[] | null }>();
</script>

<template>
  <td v-if="!cells" role="cell" class="none" colspan="4">Not known</td>
  <td v-for="{ label, text, isMain } in cells ?? []" :key="label" role="cell" :data-kind="label" :class="{ main: isMain, zero: text === '0' }">{{ text }}</td>
</template>
