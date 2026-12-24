<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import type { SuggestedProject } from "../suggestions/model.ts";
import SuggestingField from "../suggestions/SuggestingField.vue";
import { createLetter, type Letter, letterText } from "./letter.ts";

const { team, bot, project, ask, isOpen } = defineProps<{ readonly team: string; readonly bot: BotView; readonly project: SuggestedProject; readonly ask: Ask; readonly isOpen: boolean }>();
const emit = defineEmits<{ close: [] }>();

const isKept = ref(true);
const kept = keptDraft({ team, kind: "bot", id: bot.id }, () => localStorage, Date.now, (next) => (isKept.value = next));
const draft = ref(kept.first.text);
const actions = createLetter(ask, bot, kept, () => crypto.randomUUID(), (next) => {
  letter.value = next;
  if (next.kind === "saved") draft.value = "";
});
const letter = shallowRef<Letter>(actions.first);
const isFixed = computed(() => letter.value.kind === "sending" || letter.value.kind === "unknown");
const field = useTemplateRef("field");
const focus = () => field.value?.focus();
onMounted(focus);
window.addEventListener("storage", kept.followOtherTab);
onUnmounted(() => window.removeEventListener("storage", kept.followOtherTab));
watch(() => isOpen, () => nextTick(focus));

function write(text: string): void {
  draft.value = text;
  actions.write(text);
}
</script>

<template>
  <form v-show="isOpen" class="letter" :aria-label="`Message to ${bot.name}`" @submit.prevent="actions.send(draft)">
    <SuggestingField ref="field" :value="draft" :project="project" :ask="ask" rows="3" :aria-label="`Message to ${bot.name}`" :readonly="isFixed" @input="write(($event.target as HTMLTextAreaElement).value)" @keydown.meta.enter.prevent="actions.send(draft)" @keydown.ctrl.enter.prevent="actions.send(draft)" />
    <p role="status" :class="letter.kind === 'refused' || letter.kind === 'unknown' ? 'problem' : 'details'">{{ letterText(letter) }}</p>
    <p v-if="!isKept" role="status" class="details">{{ notKeptText }}</p>
    <div class="actions">
      <button type="submit" :disabled="letter.kind === 'sending' || !draft.trim()">{{ letter.kind === "unknown" ? "Try again" : "Send" }}</button>
      <button v-if="letter.kind === 'unknown'" type="button" @click="actions.writeAnother">Edit as a new message</button>
      <button type="button" :disabled="letter.kind === 'sending'" @click="emit('close')">Close</button>
    </div>
  </form>
</template>
