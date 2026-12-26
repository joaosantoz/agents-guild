<script setup lang="ts">
import { keepSame } from "../same.ts";
import { limitedCards } from "../limits/text.ts";
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import BoardColumns from "./BoardColumns.vue";
import { byName } from "./epics.ts";
import EpicsDialog from "./EpicsDialog.vue";
import { createBoardModel } from "./model.ts";
import NewCardDialog from "./NewCardDialog.vue";
import { boardRequests } from "./requests.ts";

const { team, project: chosenProject, mark, ask, isShown, wanted } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly ask: Ask; readonly isShown: boolean; readonly wanted: { readonly number: number; readonly isLast: () => boolean } | null }>();
const emit = defineEmits<{ openCard: [card: { readonly project: number; readonly number: number }] }>();

const requests = boardRequests(ask);
const model = createBoardModel(requests, () => crypto.randomUUID(), shallowRef);
const project = computed(() => model.project.value);
const list = computed(() => model.list.value);
const epics = computed(() => byName(list.value?.epics ?? []));
const columns = useTemplateRef("columns");
const isListingEpics = ref(false);
const listProblem = computed(() => model.listProblem.value);
const moveProblem = computed(() => model.moveProblem.value);
const isCreating = ref(false);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const projects = computed(() => known.value?.projects ?? []);

const bots = computed(() => (known.value?.bots ?? []).filter((bot) => bot.project === project.value));
// The state comes whole many times a second, and the cards are drawn again only when this changes.
const limited = computed((before?: ReadonlyMap<number, string>) => keepSame(before, known.value ? limitedCards(known.value, project.value) : new Map()));
const prefix = computed(() => projects.value.find(({ id }) => id === project.value)?.cardPrefix ?? "");
const botName = (id: number) => known.value?.bots.find((bot) => bot.id === id)?.name ?? "a removed bot";

// A hidden board waits.
watch(() => [chosenProject, isShown, mark] as const, () => {
  if (isShown && chosenProject !== null) void model.show(chosenProject);
}, { immediate: true });

// "Open in Board" comes with the project of its card, which can still be on its way.
async function find({ number, isLast }: { readonly number: number; readonly isLast: () => boolean }): Promise<void> {
  if (chosenProject === null) return;
  await model.show(chosenProject);
  while (isLast() && list.value && !list.value.lines.some((line) => line.number === number)) {
    const { length } = list.value.lines;
    await model.showMoreDone();
    if (list.value.lines.length === length) return;
  }
  await nextTick();
  if (isLast()) await columns.value?.showCard(number);
}
watch(() => wanted, (next) => next && void find(next), { immediate: true, flush: "post" });
</script>

<template>
  <section class="board" aria-labelledby="board-title">
    <header>
      <h2 id="board-title">Board</h2>
      <div v-if="project !== null" class="tools">
        <button type="button" @click="isListingEpics = true">Epics</button>
        <button type="button" @click="isCreating = true">New card</button>
      </div>
    </header>
    <p v-if="!known" class="problem" role="alert">The app can't read the team now.</p>
    <p v-else-if="!projects.length" class="empty">Create a project in Team, and then its cards.</p>
    <p v-if="listProblem" class="problem" role="alert">{{ listProblem }}</p>
    <template v-if="list">
      <p v-if="!list.lines.length" class="empty">This project has no cards.</p>
      <p v-if="moveProblem" class="problem" role="alert">{{ moveProblem }}</p>
      <BoardColumns ref="columns" :key="project ?? 0" :model="model" :list="list" :epics="epics" :prefix="prefix" :bots="bots" :bot-name="botName" :limited="limited" @open="(number) => project !== null && emit('openCard', { project, number })" />
    </template>
    <div v-else-if="project !== null && !listProblem" class="shapes" aria-hidden="true">
      <div v-for="column in 4" :key="column"><span></span><span></span></div>
    </div>
    <EpicsDialog v-if="isListingEpics && project !== null" :key="project" :project="project" :requests="requests" :epics="epics" :refresh="model.refresh" @show="columns?.showEpic($event)" @close="isListingEpics = false" />
    <NewCardDialog v-if="isCreating" :model="model" :bots="bots" :epics="epics" @close="isCreating = false" />
  </section>
</template>
