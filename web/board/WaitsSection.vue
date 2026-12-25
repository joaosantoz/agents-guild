<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from "vue";
import type { CardLabel, WaitedCardView } from "../../contract/board.ts";
import { lastChoice } from "../last-choice.ts";
import type { BoardModel, Opened } from "./model.ts";
import type { Names } from "./text.ts";
import { nextStartTexts } from "./wait-list.ts";
import WaitedCards from "./WaitedCards.vue";
import WaitField from "./WaitField.vue";

const { model, card, project, prefix, botName } = defineProps<{ readonly model: BoardModel; readonly card: Opened; readonly project: number; readonly prefix: string; readonly botName: Names }>();
const emit = defineEmits<{ open: [label: CardLabel] }>();

const title = useTemplateRef("title");
const field = useTemplateRef("field");
const isLocked = computed(() => card.isSending || card.isGone);
const notes = computed(() => nextStartTexts(card.waitsFor, card.number, prefix));

async function remove({ number }: WaitedCardView): Promise<void> {
  const isLast = lastChoice.hold();
  await model.removeWait(number);
  await nextTick();
  if (isLast()) field.value?.focus();
}

async function confirm(waited: WaitedCardView): Promise<void> {
  const isLast = lastChoice.hold();
  await model.confirmDone(waited);
  await nextTick();
  if (isLast()) title.value?.focus();
}
</script>

<template>
  <section class="waitList" aria-labelledby="waits-title">
    <h3 id="waits-title" ref="title" tabindex="-1">Waits for</h3>
    <p v-if="!card.waitsFor.length" class="details">No other card. Start sends it at once.</p>
    <WaitedCards :cards="card.waitsFor" :project="project" :prefix="prefix" :bot-name="botName" :is-locked="isLocked" can-remove :note="notes.length ? 'waits-next' : undefined" @open="(label) => emit('open', label)" @confirm="confirm" @remove="remove" />
    <div v-if="notes.length" id="waits-next">
      <p v-for="note in notes" :key="note" class="details">{{ note }}</p>
    </div>
    <WaitField ref="field" :model="model" :card="card" :prefix="prefix" />
  </section>
</template>
