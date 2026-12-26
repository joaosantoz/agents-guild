<script setup lang="ts">
import OtherTab from "../OtherTab.vue";
import type { CardOthers } from "./card-others.ts";
import type { KeptField } from "./model.ts";

const { field, others, now } = defineProps<{ readonly field: KeptField; readonly others: CardOthers; readonly now: number }>();
const emit = defineEmits<{ discarded: [] }>();

function discard(one: { readonly discard: () => void }): void {
  one.discard();
  emit("discarded");
}
</script>

<template>
  <OtherTab v-for="one in others.of(field)" :key="one.slot" :at="one.at" :now="now" :parts="[{ name: null, text: one.text }]" @discard="discard(one)" />
</template>
