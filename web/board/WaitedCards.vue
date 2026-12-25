<script setup lang="ts">
import type { CardLabel, WaitedCardView } from "../../contract/board.ts";
import type { Names } from "./text.ts";
import { waitedStateText } from "./wait-list.ts";

const { cards, project, prefix, botName, isLocked, canRemove = false, note = undefined } = defineProps<{ readonly cards: readonly WaitedCardView[]; readonly project: number; readonly prefix: string; readonly botName: Names; readonly isLocked: boolean; readonly canRemove?: boolean; readonly note?: string | undefined }>();
const emit = defineEmits<{ open: [label: CardLabel]; confirm: [card: WaitedCardView]; remove: [card: WaitedCardView] }>();

const keyOf = ({ number }: WaitedCardView): string => `${prefix}-${number}`;

function open(card: WaitedCardView): void {
  if (card.state !== "removed") emit("open", { key: keyOf(card), project, number: card.number, title: card.title, place: card.state === "missing" ? card.place : "done" });
}
</script>

<template>
  <ul v-if="cards.length" class="waitedCards">
    <li v-for="card in cards" :key="card.number">
      <p class="what"><button v-if="card.state !== 'removed'" type="button" class="link" @click="open(card)">{{ keyOf(card) }}</button><template v-else>{{ keyOf(card) }}</template> {{ card.title }}</p>
      <p class="where" :class="{ review: card.state === 'toConfirm', error: card.state === 'removed' }">{{ waitedStateText(card, botName) }}</p>
      <div class="actions">
        <button v-if="card.state === 'toConfirm'" type="button" class="confirmDone" :disabled="isLocked" :aria-label="`Confirm Done of ${keyOf(card)}`" :aria-describedby="note" @click="emit('confirm', card)">Confirm Done</button>
        <button v-if="canRemove" type="button" :disabled="isLocked" :aria-label="`Remove ${keyOf(card)}`" :aria-describedby="card.startsIfRemoved ? note : undefined" @click="emit('remove', card)">Remove</button>
      </div>
    </li>
  </ul>
</template>
