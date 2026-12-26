<script setup lang="ts">
import { computed, nextTick, shallowRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import CardDialog from "./CardDialog.vue";
import { byName } from "./epics.ts";
import { createBoardModel } from "./model.ts";
import { focusWork } from "./open-dialog.ts";
import { boardRequests } from "./requests.ts";
import { changeAnchor } from "./text.ts";
import type { WantedCard } from "./wanted-card.ts";

// The only open card of the page. It has its own reading of the board, so the board behind it stays as it is.
const { team, mark, wanted, isConnected, ask } = defineProps<{ readonly team: TeamView; readonly mark: string | null; readonly wanted: WantedCard; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const model = createBoardModel(boardRequests(ask), () => crypto.randomUUID(), shallowRef);
const card = computed(() => model.opened.value);
const project = computed(() => model.project.value);
const epics = computed(() => byName(model.list.value?.epics ?? []));
const prefixes = computed(() => team.projects.map(({ cardPrefix }) => cardPrefix));
const prefix = computed(() => team.projects.find(({ id }) => id === project.value)?.cardPrefix ?? "");
const bots = computed(() => team.bots.filter((bot) => bot.project === project.value));
const botName = (id: number) => team.bots.find((bot) => bot.id === id)?.name ?? "a removed bot";

async function open({ project: ofProject, number, comment, isToAnswer, isLast }: WantedCard): Promise<void> {
  await model.follow(ofProject, number, isLast);
  await nextTick();
  if (!isLast()) return;
  if (isToAnswer) focusWork(card.value?.work?.kind === "waitsForCards");
  if (comment) document.getElementById(changeAnchor("change", comment))?.scrollIntoView({ block: "center" });
}

watch(() => wanted, (next) => void open(next), { immediate: true });
watch(() => mark, () => {
  if (card.value) void model.refresh();
});
</script>

<template>
  <CardDialog v-if="card" :key="`${project} ${card.number}`" :model="model" :card="card" :prefix="prefix" :prefixes="prefixes" :bots="bots" :queue="team.queue" :is-connected="isConnected" :ask="ask" :epics="epics" :bot-name="botName" @open-card="(label) => emit('openCard', label)" />
</template>
