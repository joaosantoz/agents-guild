<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { cardPlaces } from "../../contract/board.ts";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import CardDialog from "./CardDialog.vue";
import { createBoardModel } from "./model.ts";
import NewCardDialog from "./NewCardDialog.vue";
import { boardRequests } from "./requests.ts";
import { authorName, placeNames } from "./text.ts";

const { team, mark, ask, isShown } = defineProps<{ readonly team: NonNullable<TeamState>; readonly mark: string | null; readonly ask: Ask; readonly isShown: boolean }>();

const model = createBoardModel(boardRequests(ask), () => crypto.randomUUID(), shallowRef);
const project = computed(() => model.project.value);
const list = computed(() => model.list.value);
const listProblem = computed(() => model.listProblem.value);
const opened = computed(() => model.opened.value);
const isCreating = ref(false);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const projects = computed(() => known.value?.projects ?? []);
const candidate = shallowRef<{ readonly id: number; readonly name: string } | null>(null);

const bots = computed(() => (known.value?.bots ?? []).filter((bot) => bot.project === project.value));
const prefix = computed(() => projects.value.find(({ id }) => id === project.value)?.cardPrefix ?? "");
const botName = (id: number) => known.value?.bots.find((bot) => bot.id === id)?.name ?? "a removed bot";
const columns = computed(() => cardPlaces.map((place) => ({ place, lines: list.value?.lines.filter((line) => line.place === place) ?? [] })));
const doneLeft = computed(() => (list.value ? list.value.doneCount - list.value.lines.filter((line) => line.place === "done").length : 0));

function choose(next: number): void {
  isCreating.value = false;
  void model.show(next);
}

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

onMounted(() => {
  const [first] = projects.value;
  if (first) choose(first.id);
});
watch(() => projects.value[0]?.id, (first) => {
  if (first !== undefined && project.value === null) choose(first);
});
watch(() => [mark, isShown] as const, () => {
  if (isShown) void model.refresh();
});
</script>

<template>
  <section class="board" aria-labelledby="board-title">
    <header>
      <h2 id="board-title">Board</h2>
      <div v-if="project !== null" class="tools">
        <select :value="project" aria-label="Project" @change="choose(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="{ id, name } in projects" :key="id" :value="id">{{ name }}</option>
        </select>
        <button type="button" @click="isCreating = true">New card</button>
      </div>
    </header>
    <p v-if="!known" class="problem" role="alert">The app can't read the team now.</p>
    <p v-else-if="!projects.length" class="empty">Create a project in Team, and then its cards.</p>
    <p v-if="listProblem" class="problem" role="alert">{{ listProblem }}</p>
    <template v-if="list">
      <p v-if="!list.lines.length" class="empty">This project has no cards.</p>
      <div class="columns">
        <section v-for="{ place, lines } in columns" :key="place" :aria-label="placeNames[place]" class="column">
          <h3>{{ placeNames[place] }} ({{ place === "done" ? list.doneCount : lines.length }})</h3>
          <p v-if="!lines.length" class="empty">No cards.</p>
          <ul v-else>
            <li v-for="line in lines" :key="line.number">
              <button type="button" class="card" @click="model.open(line.number)">
                <span class="details">{{ prefix }}-{{ line.number }}</span>
                <span class="name">{{ line.title }}</span>
                <span class="details">{{ line.bot === null ? "No bot" : botName(line.bot) }}<template v-if="line.priority">, {{ line.priority }}</template><template v-if="line.isFixed">, fixed</template></span>
                <span v-if="line.approval" :class="['details', { review: line.approval.hasChangedSince }]">Approved by {{ authorName(line.approval.author, botName) }}<template v-if="line.approval.hasChangedSince">, changed after that</template></span>
              </button>
            </li>
          </ul>
          <button v-if="place === 'done' && doneLeft > 0" type="button" class="link" @click="model.showMoreDone()">Show more ({{ doneLeft }} older)</button>
        </section>
      </div>
      <fieldset v-if="bots.length" class="managers">
        <legend>Who manages the board</legend>
        <label v-for="bot in bots" :key="bot.id" class="check">
          <input type="checkbox" :checked="list.managers.includes(bot.id)" @change="manage(bot, $event)" />
          {{ bot.name }}
        </label>
      </fieldset>
    </template>
    <CardDialog v-if="opened" :key="`${project} ${opened.number}`" :model="model" :card="opened" :prefix="prefix" :bots="bots" :bot-name="botName" />
    <NewCardDialog v-if="isCreating" :model="model" :bots="bots" @close="isCreating = false" />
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
