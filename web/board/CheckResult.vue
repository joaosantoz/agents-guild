<script setup lang="ts">
import type { CardLabel } from "../../contract/board.ts";
import FormattedText from "../formatted/FormattedText.vue";
import type { CheckText } from "./check-text.ts";
import CommandBox from "./CommandBox.vue";

const { shown, bot, hasTitle, prefixes, labels } = defineProps<{ readonly shown: CheckText; readonly bot: string; readonly hasTitle: boolean; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();
</script>

<template>
  <p v-if="hasTitle" class="situation" :class="shown.tone">{{ shown.title }}</p>
  <template v-if="shown.passed">
    <div class="said" tabindex="0" role="group" :aria-label="`Result of ${bot}`"><FormattedText :text="shown.result ?? ''" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></div>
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
    <div class="said" tabindex="0" role="group" :aria-label="`Result of ${bot}`"><FormattedText :text="shown.result ?? ''" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></div>
  </template>
</template>
