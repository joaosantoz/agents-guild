<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import { placeNames } from "./text.ts";

const mostAtFirst = 5;

const { cards } = defineProps<{ readonly cards: readonly CardLabel[] }>();
const emit = defineEmits<{ open: [label: CardLabel] }>();

const id = useId();
const list = useTemplateRef("list");
const isWhole = ref(false);
const shown = computed(() => (isWhole.value ? cards : cards.slice(0, mostAtFirst)));

async function showAll(): Promise<void> {
  isWhole.value = true;
  await nextTick();
  list.value?.querySelectorAll("button")[mostAtFirst]?.focus();
}
</script>

<template>
  <div class="namedCards">
    <h3 :id="id">Cards mentioned</h3>
    <ul ref="list" role="list" :aria-labelledby="id">
      <li v-for="card in shown" :key="card.key">
        <button type="button" @click="emit('open', card)"><span class="key">{{ card.key }}</span> <span class="name">{{ card.title }}</span> <span class="place">{{ placeNames[card.place] }}</span></button>
      </li>
    </ul>
    <button v-if="shown.length < cards.length" type="button" class="link" @click="showAll">Show all {{ cards.length }}</button>
  </div>
</template>
