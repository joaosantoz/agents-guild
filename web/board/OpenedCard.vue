<script setup lang="ts">
import { computed } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import CardDialog from "./CardDialog.vue";
import type { BoardModel } from "./model.ts";
import type { Names } from "./text.ts";

const { model } = defineProps<{ readonly model: BoardModel; readonly prefix: string; readonly prefixes: readonly string[]; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly botName: Names }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const card = computed(() => model.opened.value);
</script>

<template>
  <CardDialog v-if="card" :key="`${model.project.value} ${card.number}`" :model="model" :card="card" :prefix="prefix" :prefixes="prefixes" :bots="bots" :bot-name="botName" @open-card="(label) => emit('openCard', label)" />
</template>
