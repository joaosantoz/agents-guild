<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import type { TeamPause } from "../../contract/queue.ts";
import type { Ask } from "../connection.ts";
import { ignoreRepeat } from "../held-key.ts";
import { useTeamActions } from "./actions.ts";
import { goOnText, pauseAllText, pauseText } from "./queue-text.ts";
import { changePause } from "./requests.ts";

const { pause, ask } = defineProps<{ readonly pause: TeamPause | null; readonly work: string; readonly projects: number; readonly now: number; readonly ask: Ask }>();

const { isSending, refusalOf, send } = useTeamActions();
const root = useTemplateRef("root");
const isAsking = ref(false);
const isPausing = ref(false);
// What was refused is said only while it can still be asked.
const refusal = computed(() => refusalOf(pause ? "resume on the page" : "pause"));

const focusFirst = async (): Promise<void> => {
  await nextTick();
  root.value?.querySelector("button")?.focus();
};

function choose(isOpen: boolean): void {
  if (isPausing.value) return;
  isAsking.value = isOpen;
  void focusFirst();
}

// The buttons change under the pointer, so the second click of a double one would answer the question or close it. They aren't disabled while it sends, or they would lose the focus.
async function change({ detail }: MouseEvent): Promise<void> {
  if (detail > 1 || isSending.value) return;
  if (pause) return send("resume on the page", () => changePause(ask, "go-on"));
  isPausing.value = true;
  await send("pause", () => changePause(ask, "pause"));
  isPausing.value = false;
  if (refusalOf("pause") || !isAsking.value) return;
  const hadFocus = root.value?.contains(document.activeElement);
  isAsking.value = false;
  if (hadFocus) await focusFirst();
}

watch(() => Boolean(pause), () => {
  const hadFocus = root.value?.contains(document.activeElement);
  isAsking.value = false;
  if (hadFocus) void focusFirst();
});
</script>

<template>
  <div ref="root" class="pauseLine">
    <template v-if="pause">
      <p>{{ pauseText(pause, now) }}</p>
      <button type="button" :aria-disabled="isSending || undefined" @keydown.enter="ignoreRepeat" @click="change">{{ goOnText(pause) }}</button>
    </template>
    <div v-else-if="isAsking" class="pauseQuestion" role="group" aria-labelledby="pause-question" @keydown.esc.stop.prevent="choose(false)">
      <p id="pause-question">Nothing new goes out until you resume.</p>
      <span><button type="button" :aria-disabled="isSending || undefined" @keydown.enter="ignoreRepeat" @click="change">{{ isPausing ? "Pausing…" : "Pause" }}</button><button type="button" :aria-disabled="isPausing || undefined" @keydown.enter="ignoreRepeat" @click="({ detail }) => detail < 2 && choose(false)">Keep going</button></span>
    </div>
    <template v-else>
      <p>{{ work }}</p>
      <button type="button" @keydown.enter="ignoreRepeat" @click="choose(true)">{{ pauseAllText(projects) }}</button>
    </template>
    <p v-if="refusal" class="problem" role="alert">{{ refusal.message }}</p>
  </div>
</template>
