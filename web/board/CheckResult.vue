<script setup lang="ts">
import type { CheckText } from "./check-text.ts";
import CommandBox from "./CommandBox.vue";

const { shown, bot, hasTitle } = defineProps<{ readonly shown: CheckText; readonly bot: string; readonly hasTitle: boolean }>();
</script>

<template>
  <p v-if="hasTitle" class="situation" :class="shown.tone">{{ shown.title }}</p>
  <template v-if="shown.passed">
    <p class="said" tabindex="0" role="group" :aria-label="`Result of ${bot}`">{{ shown.result }}</p>
    <p class="situation done">The Check passed <span class="details">{{ shown.passed }}</span></p>
  </template>
  <p v-for="note in shown.notes" :key="note" class="details">{{ note }}</p>
  <CommandBox v-if="shown.path !== null" :text="shown.path" label="Folders where the app looks for the command" />
  <p v-if="shown.warning" class="review">{{ shown.warning }}</p>
  <template v-if="shown.command !== null">
    <CommandBox :text="shown.command" label="Command of the Check" />
    <p class="details">In {{ shown.folder }}. Work in a worktree isn't checked.</p>
  </template>
  <details v-if="shown.output !== null" :open="shown.isOutputOpen">
    <summary>End of the output</summary>
    <CommandBox class="output" :text="shown.output || 'The command wrote nothing.'" label="End of the output" />
  </details>
  <template v-if="shown.result !== null && !shown.passed">
    <p class="details">{{ bot }} says that this card is done:</p>
    <p class="said" tabindex="0" role="group" :aria-label="`Result of ${bot}`">{{ shown.result }}</p>
  </template>
</template>
