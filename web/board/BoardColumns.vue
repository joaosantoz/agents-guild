<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { type BoardListAnswer, type CardPlace, cardPlaces, cardPriorities, type EpicView } from "../../contract/board.ts";
import { lastChoice } from "../last-choice.ts";
import ColumnCards from "./ColumnCards.vue";
import { progress } from "./epics.ts";
import { everything, type Filter, filtered, isFiltering, typedText, withPresentEpic } from "./filter.ts";
import type { BoardModel } from "./model.ts";
import { type Direction, dropped, type Move, neighbour, stepped } from "./moves.ts";
import { type Names, placeNames } from "./text.ts";

const { model, list, epics, prefix, bots, botName } = defineProps<{ readonly model: BoardModel; readonly list: BoardListAnswer; readonly epics: readonly EpicView[]; readonly prefix: string; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly botName: Names; readonly limited: ReadonlyMap<number, string> }>();

const directions: Readonly<Record<string, Direction>> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

const area = useTemplateRef("area");
const filter = ref<Filter>(everything);
const search = useTemplateRef("search");
const epicSelect = useTemplateRef("epicSelect");
const typed = typedText((text) => narrow({ text }));
onUnmounted(typed.reset);
watch(() => epics, () => {
  filter.value = withPresentEpic(filter.value, epics);
});
let dragged: number | null = null;

const shown = computed(() => filtered(list.lines, filter.value, prefix));
const visible = computed(() => new Set(shown.value.map(({ number }) => number)));
const columns = computed(() =>
  cardPlaces.map((place) => {
    const all = list.lines.filter((line) => line.place === place);
    const lines = all.filter((line) => visible.value.has(line.number));
    const total = place === "done" ? list.doneCount : all.length;
    return { place, all, lines, count: isFiltering(filter.value) ? `${lines.length} of ${total}` : String(total) };
  }),
);
const epicNames = computed(() => new Map(epics.map(({ id, name }) => [id, name])));
const chosenEpic = computed(() => epics.find(({ id }) => id === filter.value.epic));
const doneLeft = computed(() => list.doneCount - list.lines.filter((line) => line.place === "done").length);

function narrow(changes: Partial<Filter>): void {
  filter.value = { ...filter.value, ...changes };
}

function clear(): void {
  typed.reset();
  if (search.value) search.value.value = "";
  filter.value = everything;
}

async function showEpic(epic: number): Promise<void> {
  clear();
  narrow({ epic });
  await nextTick();
  epicSelect.value?.focus();
}

defineExpose({ showEpic });

const cardOf = (number: number) => area.value?.querySelector<HTMLButtonElement>(`[data-card="${number}"]`);
const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;
const idIn = (value: string) => (value === "any" || value === "none" ? value : Number(value));

function open(number: number): void {
  lastChoice.choose();
  void model.open(number, lastChoice.hold());
}

async function move(number: number, target: Move | null): Promise<void> {
  if (!target) return;
  const inFocus = document.activeElement;
  await model.move(number, target);
  await nextTick();
  if ([inFocus, document.body].includes(document.activeElement)) cardOf(number)?.focus();
}

function press(event: KeyboardEvent, number: number): void {
  const direction = directions[event.key];
  if (!direction || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (event.altKey) return void move(number, stepped(list.lines, shown.value, number, direction));
  const next = neighbour(shown.value, number, direction);
  if (next !== null) cardOf(next)?.focus();
}

function drag(event: DragEvent, number: number): void {
  dragged = number;
  event.dataTransfer?.setData("text/plain", `${prefix}-${number}`);
}

function hover(event: DragEvent): void {
  if (dragged !== null) event.preventDefault();
}

function drop(event: DragEvent, place: CardPlace, before: number | null): void {
  if (dragged === null) return;
  event.preventDefault();
  void move(dragged, dropped(list.lines, dragged, place, before));
  dragged = null;
}
</script>

<template>
  <div ref="area">
    <div class="filters" role="search">
      <input ref="search" type="search" aria-label="Filter by title or key" placeholder="Title or key" @input="typed.write(valueIn($event))" @keydown.enter="typed.flush()" />
      <select :value="filter.bot" aria-label="Filter by bot" @change="narrow({ bot: idIn(valueIn($event)) })">
        <option value="any">Any bot</option>
        <option value="none">No bot</option>
        <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
      </select>
      <select :value="filter.priority" aria-label="Filter by priority" @change="narrow({ priority: valueIn($event) as Filter['priority'] })">
        <option value="any">Any priority</option>
        <option v-for="priority in cardPriorities" :key="priority">{{ priority }}</option>
      </select>
      <select v-if="epics.length" ref="epicSelect" :value="filter.epic" aria-label="Filter by epic" @change="narrow({ epic: idIn(valueIn($event)) })">
        <option value="any">Any epic</option>
        <option value="none">No epic</option>
        <option v-for="{ id, name } in epics" :key="id" :value="id">{{ name }}</option>
      </select>
      <button v-if="isFiltering(filter)" type="button" class="link" @click="clear">Clear</button>
    </div>
    <p class="details sum" role="status">{{ chosenEpic ? `${chosenEpic.name}: ${progress(chosenEpic)}` : "" }}</p>
    <p v-if="isFiltering(filter) && doneLeft > 0" class="details">The filter doesn't look at the older cards of Done that aren't loaded.</p>
    <div class="columns">
      <section v-for="{ place, all, lines, count } in columns" :key="place" :aria-label="placeNames[place]" class="column" @dragover="hover" @drop="drop($event, place, null)">
        <h3>{{ placeNames[place] }} <span>({{ count }})</span></h3>
        <p v-if="!lines.length" class="empty">No cards.</p>
        <ColumnCards :lines="all" :visible="visible" :prefix="prefix" :bot-name="botName" :epic-names="epicNames" :limited="limited" @open="open" @press="press" @drag="drag" @drag-end="dragged = null" @drop-on="(event, before) => drop(event, place, before)" />
        <button v-if="place === 'done' && doneLeft > 0" type="button" class="link" @click="model.showMoreDone()">Show more ({{ doneLeft }} older)</button>
      </section>
    </div>
    <p class="details hint">Arrows go from card to card. Alt with an arrow moves the card.</p>
  </div>
</template>
