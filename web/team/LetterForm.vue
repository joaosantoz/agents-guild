<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { createLetter, type Letter, letterText } from "./letter.ts";

const { bot, ask, isOpen } = defineProps<{ readonly bot: BotView; readonly ask: Ask; readonly isOpen: boolean }>();
const emit = defineEmits<{ close: [] }>();

const draft = ref("");
const letter = shallowRef<Letter>({ kind: "writing" });
const actions = createLetter(ask, bot, () => crypto.randomUUID(), (next) => {
  letter.value = next;
  if (next.kind === "saved") draft.value = "";
});
const isFixed = computed(() => letter.value.kind === "sending" || letter.value.kind === "unknown");
const field = useTemplateRef("field");
const focus = () => field.value?.focus();
onMounted(focus);
watch(() => isOpen, () => nextTick(focus));
</script>

<template>
  <form v-show="isOpen" class="letter" :aria-label="`Message to ${bot.name}`" @submit.prevent="actions.send(draft)">
    <textarea ref="field" v-model="draft" rows="3" :aria-label="`Message to ${bot.name}`" :readonly="isFixed" @keydown.meta.enter.prevent="actions.send(draft)" @keydown.ctrl.enter.prevent="actions.send(draft)"></textarea>
    <p role="status" :class="letter.kind === 'refused' || letter.kind === 'unknown' ? 'problem' : 'details'">{{ letterText(letter) }}</p>
    <div class="actions">
      <button type="submit" :disabled="letter.kind === 'sending' || !draft.trim()">{{ letter.kind === "unknown" ? "Try again" : "Send" }}</button>
      <button v-if="letter.kind === 'unknown'" type="button" @click="actions.writeAnother">Edit as a new message</button>
      <button type="button" :disabled="letter.kind === 'sending'" @click="emit('close')">Close</button>
    </div>
  </form>
</template>
