<script setup lang="ts">
import { computed } from "vue";
import type { CardLabel, EpicView } from "../../contract/board.ts";
import type { QueueView } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import CardDialog from "./CardDialog.vue";
import type { BoardModel } from "./model.ts";
import type { Names } from "./text.ts";

const { model } = defineProps<{ readonly model: BoardModel; readonly prefix: string; readonly prefixes: readonly string[]; readonly bots: readonly BotView[]; readonly queue: QueueView; readonly isConnected: boolean; readonly ask: Ask; readonly epics: readonly EpicView[]; readonly botName: Names }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const card = computed(() => model.opened.value);
</script>

<template>
  <CardDialog v-if="card" :key="`${model.project.value} ${card.number}`" :model="model" :card="card" :prefix="prefix" :prefixes="prefixes" :bots="bots" :queue="queue" :is-connected="isConnected" :ask="ask" :epics="epics" :bot-name="botName" @open-card="(label) => emit('openCard', label)" />
</template>
