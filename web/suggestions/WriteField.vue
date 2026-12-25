<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import { isTouch, sendsWith, sendTitle } from "./enter.ts";
import type { SuggestedProject } from "./model.ts";
import SuggestingField from "./SuggestingField.vue";

const { canSend, sendText = "Send", longest = undefined } = defineProps<{ readonly value: string; readonly project: SuggestedProject; readonly ask: Ask; readonly name: string; readonly placeholder: string; readonly canSend: boolean; readonly isFixed?: boolean; readonly sendText?: string; readonly longest?: number }>();
const emit = defineEmits<{ write: [text: string]; send: [] }>();

const onTouch = isTouch(window);
const field = useTemplateRef("field");

function press(event: KeyboardEvent): void {
  if (!sendsWith(event, onTouch)) return;
  event.preventDefault();
  if (canSend) emit("send");
}
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <div class="write">
    <SuggestingField ref="field" :value="value" :project="project" :ask="ask" rows="1" :maxlength="longest" :aria-label="name" :placeholder="placeholder" :readonly="isFixed" @input="emit('write', ($event.target as HTMLTextAreaElement).value)" @keydown="press" />
    <button type="submit" class="send" :title="sendTitle(onTouch)" :aria-label="sendText" :disabled="!canSend"><Icon name="send" /></button>
  </div>
</template>
