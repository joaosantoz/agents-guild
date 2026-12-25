<script setup lang="ts">
import type { CheckText } from "./check-text.ts";

const { shown, bot } = defineProps<{ readonly shown: CheckText; readonly bot: string }>();
</script>

<template>
  <section aria-label="Work">
    <h3>Work</h3>
    <p :class="shown.tone">{{ shown.title }}</p>
    <p v-for="note in shown.notes" :key="note">{{ note }}</p>
    <template v-if="shown.result !== null">
      <p class="details">Result of {{ bot }}:</p>
      <p class="text">{{ shown.result }}</p>
    </template>
    <template v-if="shown.command !== null">
      <p class="details">Command, in {{ shown.folder }}. Work in a worktree isn't checked.</p>
      <p class="text">{{ shown.command }}</p>
    </template>
    <details v-if="shown.output !== null">
      <summary>End of the output</summary>
      <p class="text">{{ shown.output || "The command wrote nothing." }}</p>
    </details>
  </section>
</template>
