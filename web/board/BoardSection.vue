<script setup lang="ts">
import { keepSame } from "../same.ts";
import { limitedCards } from "../limits/text.ts";
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import BoardColumns from "./BoardColumns.vue";
import { byName } from "./epics.ts";
import EpicsDialog from "./EpicsDialog.vue";
import { createBoardModel } from "./model.ts";
import NewCardDialog from "./NewCardDialog.vue";
import OpenedCard from "./OpenedCard.vue";
import { boardRequests } from "./requests.ts";
import { focusWork } from "./open-dialog.ts";
import { changeAnchor } from "./text.ts";

const { team, project: chosenProject, mark, ask, isShown, isConnected, wanted } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly ask: Ask; readonly isShown: boolean; readonly isConnected: boolean; readonly wanted: { readonly project: number; readonly number: number; readonly comment?: number | null; readonly isToAnswer?: boolean; readonly isLast: () => boolean } | null }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const requests = boardRequests(ask);
const model = createBoardModel(requests, () => crypto.randomUUID(), shallowRef);
const project = computed(() => model.project.value);
const list = computed(() => model.list.value);
const epics = computed(() => byName(list.value?.epics ?? []));
const columns = useTemplateRef("columns");
const isListingEpics = ref(false);
const listProblem = computed(() => model.listProblem.value);
const moveProblem = computed(() => model.moveProblem.value);
const prefixes = computed(() => projects.value.map(({ cardPrefix }) => cardPrefix));
const isCreating = ref(false);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const projects = computed(() => known.value?.projects ?? []);
const candidate = shallowRef<{ readonly id: number; readonly name: string } | null>(null);

const bots = computed(() => (known.value?.bots ?? []).filter((bot) => bot.project === project.value));
// The state comes whole many times a second, and the cards are drawn again only when this changes.
const limited = computed((before?: readonly number[]) => keepSame(before, known.value ? limitedCards(known.value.queue, bots.value.map(({ id }) => id)) : []));
const prefix = computed(() => projects.value.find(({ id }) => id === project.value)?.cardPrefix ?? "");
const botName = (id: number) => known.value?.bots.find((bot) => bot.id === id)?.name ?? "a removed bot";

function manage(bot: { readonly id: number; readonly name: string }, event: Event): void {
  const box = event.target as HTMLInputElement;
  const isWanted = box.checked;
  box.checked = !isWanted;
  if (isWanted) candidate.value = bot;
  else void model.setManager(bot.id, false);
}

function give(): void {
  if (candidate.value) void model.setManager(candidate.value.id, true);
  candidate.value = null;
}

async function openWanted(card: { readonly project: number; readonly number: number; readonly comment?: number | null; readonly isToAnswer?: boolean; readonly isLast: () => boolean }): Promise<void> {
  await model.follow(card.project, card.number, card.isLast);
  await nextTick();
  if (!card.isLast()) return;
  if (card.isToAnswer) focusWork(model.opened.value?.work?.kind === "waitsForCards");
  if (!card.comment) return;
  document.getElementById(changeAnchor("change", card.comment))?.scrollIntoView({ block: "center" });
}

// A hidden board waits. Coming back to a project opens the card that was left open there, and an open dialog blocks the page also when nobody sees it.
watch(() => [chosenProject, isShown, mark] as const, () => {
  if (isShown && chosenProject !== null) void model.show(chosenProject, lastChoice.hold());
}, { immediate: true });
watch(() => wanted, (card) => {
  if (card) void openWanted(card);
}, { immediate: true });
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
      <BoardColumns ref="columns" :key="project ?? 0" :model="model" :list="list" :epics="epics" :prefix="prefix" :bots="bots" :bot-name="botName" :limited="limited" />
      <fieldset v-if="bots.length" class="managers">
        <legend>Who manages the board</legend>
        <label v-for="bot in bots" :key="bot.id" class="check">
          <input type="checkbox" :checked="list.managers.includes(bot.id)" @change="manage(bot, $event)" />
          {{ bot.name }}
        </label>
      </fieldset>
    </template>
    <div v-else-if="project !== null && !listProblem" class="shapes" aria-hidden="true">
      <div v-for="column in 4" :key="column"><span></span><span></span></div>
    </div>
    <OpenedCard v-if="known" :queue="known.queue" :is-connected="isConnected" :ask="ask" :model="model" :prefix="prefix" :prefixes="prefixes" :bots="bots" :epics="epics" :bot-name="botName" @open-card="(label) => emit('openCard', label)" />
    <EpicsDialog v-if="isListingEpics && project !== null" :key="project" :project="project" :requests="requests" :epics="epics" :refresh="model.refresh" @show="columns?.showEpic($event)" @close="isListingEpics = false" />
    <NewCardDialog v-if="isCreating" :model="model" :bots="bots" :epics="epics" @close="isCreating = false" />
    <ConfirmDialog
      v-if="candidate"
      :title="`Let ${candidate.name} manage the board?`"
      :warning="null"
      text="It will be able to approve the ideas of other bots, and to change any card of the project."
      action="Give"
      :refusal="null"
      :is-sending="false"
      @confirm="give"
      @close="candidate = null"
    />
  </section>
</template>
