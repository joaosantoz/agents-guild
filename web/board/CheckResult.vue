<script setup lang="ts">
import type { CheckText } from "./check-text.ts";

const { shown, bot, hasTitle } = defineProps<{ readonly shown: CheckText; readonly bot: string; readonly hasTitle: boolean }>();
</script>

<template>
  <p v-if="hasTitle" class="situation" :class="shown.tone">{{ shown.title }}</p>
  <p v-for="note in shown.notes" :key="note" class="details">{{ note }}</p>
  <template v-if="shown.result !== null">
    <p class="details">Result of {{ bot }}:</p>
    <p class="said" tabindex="0" role="group" :aria-label="`Result of ${bot}`">{{ shown.result }}</p>
  </template>
  <template v-if="shown.command !== null">
    <p class="details">Command, in {{ shown.folder }}. Work in a worktree isn't checked.</p>
    <p class="text">{{ shown.command }}</p>
  </template>
  <details v-if="shown.output !== null">
    <summary>End of the output</summary>
    <p class="said" tabindex="0" role="group" aria-label="End of the output">{{ shown.output || "The command wrote nothing." }}</p>
  </details>
</template>
