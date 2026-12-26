<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { CardMessage } from "../../contract/work.ts";
import BotPicture from "../list/BotPicture.vue";
import { keepPlace } from "./keep-place.ts";
import { cardKey, startedLabel, startedText } from "./of-card.ts";
import { useRunText } from "./useRunStates.ts";

// Without `run`, the card has no state: its message says one, or was not sent yet.
// `opens` begins when its message has to be seen. After that, the user can close the text.
const { card, run = null, prefix, time, opens } = defineProps<{ readonly card: CardMessage; readonly run?: number | null; readonly prefix: string; readonly time: string; readonly text: string; readonly cut?: string | null; readonly opens: boolean }>();
const emit = defineEmits<{ openCard: [card: Pick<CardLabel, "project" | "number">] }>();

const id = useId();
const button = useTemplateRef("button");
const isOpen = defineModel<boolean>("isOpen", { default: false });
watch(() => opens, (isNow) => isNow && (isOpen.value = true), { immediate: true });
const key = computed(() => cardKey(card, prefix));
const state = useRunText(() => (card.isRemoved ? null : run), () => prefix);
const toggle = () => keepPlace(button.value, () => (isOpen.value = !isOpen.value));
</script>

<template>
  <article class="startedCard" :aria-label="startedLabel(card, prefix, time)">
    <div class="startedFirst">
      <p class="startedKey">{{ key }}{{ card.isRemoved ? " · Removed" : "" }}</p>
      <p v-if="state" class="startedState">{{ state }}</p>
    </div>
    <p v-if="card.isRemoved" class="startedTitle">{{ card.title }}</p>
    <button v-else type="button" class="startedTitle" @click="emit('openCard', card)">{{ card.title }}</button>
    <div class="startedLast">
      <p><BotPicture v-if="card.startedBy.kind === 'bot'" :bot="card.startedBy.bot" :size="16" />{{ startedText(card) }} · {{ time }}</p>
      <button ref="button" type="button" class="link" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" @click="toggle">{{ isOpen ? "Hide the text" : "Text sent" }}</button>
    </div>
    <div v-if="isOpen" :id="id" class="startedText" role="region" :aria-label="`Text sent for ${key}`" tabindex="0">{{ text }}<p v-if="cut" class="cutText">{{ cut }}</p></div>
  </article>
</template>
