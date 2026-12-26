<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from "vue";
import type { BrowsersModel, BrowsersState } from "./model.ts";
import { newBrowsersKey, type NewBrowsers } from "./text.ts";

const { shown, state, model, isConnected } = defineProps<{ readonly shown: NewBrowsers; readonly state: BrowsersState; readonly model: BrowsersModel; readonly isConnected: boolean }>();
const emit = defineEmits<{ answer: [upTo: number] }>();
const answer = useTemplateRef("answer");
// Not with "disabled", which takes the focus away: a Remove changes the address, and this page connects again.
const isBlocked = computed(() => state.doing !== null || !isConnected);

async function remove(browser: number): Promise<void> {
  if (isBlocked.value || !(await model.remove(browser))) return;
  await nextTick();
  if (document.activeElement === document.body) answer.value?.focus();
}
</script>

<template>
  <li class="newBrowsers" tabindex="-1" :data-line="newBrowsersKey">
    <p class="title">{{ shown.title }}</p>
    <ul>
      <li v-for="row in shown.rows" :key="row.id">
        <p>{{ row.text }}</p>
        <button v-if="row.canRemove" type="button" :aria-disabled="isBlocked || undefined" :aria-label="`Remove ${row.name}`" @click="remove(row.id)">{{ state.doing === row.id ? "Removing…" : "Remove" }}</button>
        <p v-if="state.refused?.doing === row.id" class="problem" role="alert">{{ state.refused.message }}</p>
      </li>
    </ul>
    <button ref="answer" type="button" :aria-disabled="isBlocked || undefined" @click="isBlocked || emit('answer', shown.upTo)">{{ shown.answer }}</button>
    <p v-if="state.refused?.doing === 'seen'" class="problem" role="alert">{{ state.refused.message }}</p>
    <p v-if="shown.note" class="browserTimes">{{ shown.note }}</p>
  </li>
</template>
