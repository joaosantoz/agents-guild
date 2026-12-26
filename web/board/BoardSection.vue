<script setup lang="ts">
import { keepSame } from "../same.ts";
import { limitedCards } from "../limits/text.ts";
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import BoardColumns from "./BoardColumns.vue";
import { byName } from "./epics.ts";
import { keptTexts } from "../kept-page.ts";
import { cardName, newCardIn, newCardName } from "../kept-texts.ts";
import UnsentText from "../UnsentText.vue";
import { type RemovedText, removedTexts } from "./removed-texts.ts";
import EpicsDialog from "./EpicsDialog.vue";
import { createBoardModel, type NewCardTexts } from "./model.ts";
import NewCardDialog from "./NewCardDialog.vue";
import { notArchivedOf } from "../team/archived.ts";
import { boardRequests } from "./requests.ts";
import { unlessRefused } from "../refused.ts";

const { team, project: chosenProject, mark, ask, isShown, wanted } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly ask: Ask; readonly isShown: boolean; readonly wanted: { readonly number: number; readonly isLast: () => boolean } | null }>();
const emit = defineEmits<{ openCard: [card: { readonly project: number; readonly number: number }] }>();

const requests = boardRequests(ask);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
// The board shows a project only after the team was read.
const newTexts: NewCardTexts = {
  read: (ofProject) => (known.value ? newCardIn(keptTexts.read(known.value.id, newCardName(ofProject))) : null),
  keep: (ofProject, text) => known.value && keptTexts.keep(known.value.id, newCardName(ofProject), text),
  now: Date.now,
};
const model = createBoardModel(requests, () => crypto.randomUUID(), shallowRef, undefined, undefined, newTexts);
const project = computed(() => model.project.value);
const list = computed(() => model.list.value);
const epics = computed(() => byName(list.value?.epics ?? []));
const columns = useTemplateRef("columns");
const isListingEpics = ref(false);
const listProblem = computed(() => model.listProblem.value);
const moveProblem = computed(() => model.moveProblem.value);
const isCreating = ref(false);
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

// A text of a card that somebody removed has no other place in the page.
const removed = shallowRef<{ readonly project: number; readonly texts: readonly RemovedText[] } | null>(null);
watch(list, async (next) => {
  const [own, ofProject] = [known.value?.id, project.value];
  if (!next || own === undefined || ofProject === null) return;
  const texts = await removedTexts(new Set(next.lines.map(({ number }) => number)), {
    names: () => keptTexts.names(own, cardName(ofProject, "")),
    read: (name) => keptTexts.read(own, name),
    isRemoved: async (number) => {
      const sent = await requests.card(ofProject, number);
      return sent.kind === "refused" && sent.code === "card_not_found";
    },
  });
  if (list.value === next) removed.value = { project: ofProject, texts };
});
const removedHere = computed(() => (removed.value?.project === project.value ? removed.value.texts : []));

function discard(number: number): void {
  if (!known.value || !removed.value) return;
  keptTexts.keep(known.value.id, cardName(removed.value.project, number), null);
  removed.value = { ...removed.value, texts: removed.value.texts.filter((one) => one.number !== number) };
}

// "Open in Board" comes with the project of its card, which can still be on its way.
async function find({ number, isLast }: { readonly number: number; readonly isLast: () => boolean }): Promise<void> {
  if (chosenProject === null) return;
  await model.show(chosenProject);
  while (isLast() && list.value && !list.value.lines.some((line) => line.number === number)) {
    if (!(await model.readOlderDone())) return;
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
    <p v-if="unlessRefused(listProblem)" class="problem" role="alert">{{ listProblem }}</p>
    <UnsentText v-for="one in removedHere" :key="one.number" :title="`${prefix}-${one.number} was removed, and this text of yours wasn't saved:`" :text="one.text" @discard="discard(one.number)" />
    <template v-if="list">
      <p v-if="!list.lines.length" class="empty">This project has no cards.</p>
      <p v-if="moveProblem" class="problem" role="alert">{{ moveProblem }}</p>
      <BoardColumns ref="columns" :key="project ?? 0" :model="model" :list="list" :epics="epics" :prefix="prefix" :bots="bots" :bot-name="botName" :limited="limited" :is-paused="known?.queue.pause != null" @open="(number) => project !== null && emit('openCard', { project, number })" />
    </template>
    <div v-else-if="project !== null && !listProblem" class="shapes" aria-hidden="true">
      <div v-for="column in 4" :key="column"><span></span><span></span></div>
    </div>
    <EpicsDialog v-if="isListingEpics && project !== null" :key="project" :project="project" :requests="requests" :epics="epics" :refresh="model.refresh" @show="columns?.showEpic($event)" @close="isListingEpics = false" />
    <NewCardDialog v-if="isCreating && known" :team="known.id" :model="model" :bots="notArchivedOf(bots)" :epics="epics" @close="isCreating = false" />
  </section>
</template>
