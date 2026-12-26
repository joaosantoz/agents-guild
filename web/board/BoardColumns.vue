<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { type BoardListAnswer, type CardLineView, type CardPlace, cardPlaces, cardPriorities, type EpicView } from "../../contract/board.ts";
import { longestFilterText } from "../../contract/board-filter.ts";
import { keepSame, keepSameList, keepSameSet } from "../same.ts";
import ColumnCards from "./ColumnCards.vue";
import { progress } from "./epics.ts";
import { everything, type Filter, filtered, isFiltering, typedText, withPresentEpic } from "./filter.ts";
import type { BoardModel } from "./model.ts";
import { type Direction, type Move, neighbour, stepped } from "./moves.ts";
import { type Names, placeNames } from "./text.ts";
import { useCardDrag } from "./useCardDrag.ts";

const { model, list, epics, prefix, bots, botName } = defineProps<{ readonly model: BoardModel; readonly list: BoardListAnswer; readonly epics: readonly EpicView[]; readonly prefix: string; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly botName: Names; readonly limited: ReadonlyMap<number, string>; readonly isPaused: boolean }>();

const emit = defineEmits<{ open: [number: number] }>();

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

const around = useTemplateRef("around");
const outline = useTemplateRef("outline");
const { board, take, cancel } = useCardDrag({
  area: around,
  outline,
  list: () => list,
  shown: () => shown.value,
  canBegin: () => !model.isMoving(),
  send: (number, target, version) => move(number, target, version),
});

const shown = computed(() => filtered(board.value.lines, filter.value, prefix));
const visible = computed((before?: ReadonlySet<number>) => keepSameSet(before, new Set(shown.value.map(({ number }) => number))));
// A column whose cards are the same isn't drawn again when a card moves between two others.
const cardsOf = Object.fromEntries(cardPlaces.map((place) => [place, computed((before?: readonly CardLineView[]) => keepSameList(before, board.value.lines.filter((line) => line.place === place)))]));
// A filter that changes under the hand takes the card back.
watch(filter, (next) => {
  cancel();
  void model.filterDone(next);
});
onUnmounted(() => void model.filterDone(everything));
const found = computed(() => model.foundInDone.value);
// How many cards of Done aren't on the page: of the ones that match, or of all of them without a filter.
const doneOnPage = computed(() => (isFiltering(filter.value) ? shown.value : board.value.lines).filter((line) => line.place === "done").length);
const doneLeft = computed(() => {
  const all = isFiltering(filter.value) ? (found.value.matchCount ?? 0) : board.value.doneCount;
  return Math.max(0, all - doneOnPage.value);
});
function countOf(place: CardPlace, matching: number, total: number): string {
  if (!isFiltering(filter.value) || (place === "done" && found.value.matchCount === null)) return String(total);
  return `${matching + (place === "done" ? doneLeft.value : 0)} of ${total}`;
}
const columns = computed(() =>
  cardPlaces.map((place) => {
    const all = cardsOf[place]?.value ?? [];
    const lines = all.filter((line) => visible.value.has(line.number));
    const total = place === "done" ? board.value.doneCount : all.length;
    return { place, all, lines, count: countOf(place, lines.length, total) };
  }),
);
const epicNames = computed((before?: ReadonlyMap<number, string>) => keepSame(before, new Map(epics.map(({ id, name }) => [id, name]))));
const chosenEpic = computed(() => epics.find(({ id }) => id === filter.value.epic));

function narrow(changes: Partial<Filter>): void {
  filter.value = { ...filter.value, ...changes };
}

// The button leaves with the problem.
function lookAgain(): void {
  search.value?.focus();
  void model.lookAgainInDone();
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

async function showCard(number: number): Promise<void> {
  if (!visible.value.has(number)) clear();
  await nextTick();
  cardOf(number)?.scrollIntoView({ block: "center", inline: "nearest" });
  cardOf(number)?.focus({ preventScroll: true });
}

defineExpose({ showEpic, showCard });

const cardOf = (number: number) => area.value?.querySelector<HTMLButtonElement>(`[data-card="${number}"]`);
// The cards above get their real height only when they come near the screen. Chromium keeps what is seen in its place then, and WebKit doesn't, so the card can go back under the name of its column.
async function focusCard(number: number): Promise<void> {
  const card = cardOf(number);
  card?.focus();
  const name = card?.closest(".column")?.querySelector("h3");
  if (!card || !name) return;
  for (let frame = 0; frame < 3 && document.activeElement === card; frame++) {
    const covered = name.getBoundingClientRect().bottom - card.getBoundingClientRect().top;
    if (covered > 0) card.closest(".page")?.scrollBy(0, -covered - 8);
    await new Promise((done) => requestAnimationFrame(done));
  }
}
const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;
const idIn = (value: string) => (value === "any" || value === "none" ? value : Number(value));

async function move(number: number, target: Move | null, seen: number | null = null): Promise<void> {
  if (!target) return;
  const inFocus = document.activeElement;
  const keepsFocus = async (): Promise<void> => {
    await nextTick();
    // The focus makes the browser work out the page, so after a drop it waits until the card is drawn.
    if (seen !== null) await new Promise((done) => setTimeout(done));
    if (![inFocus, document.body].includes(document.activeElement)) return;
    if (seen === null) void focusCard(number);
    else cardOf(number)?.focus({ preventScroll: true });
  };
  const moving = model.move(number, target, seen);
  if (seen !== null) await keepsFocus();
  await moving;
  await keepsFocus();
}

function press(event: KeyboardEvent, number: number): void {
  const direction = directions[event.key];
  if (!direction || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (event.altKey) return void move(number, stepped(list.lines, shown.value, number, direction));
  const next = neighbour(shown.value, number, direction);
  if (next !== null) void focusCard(next);
}
</script>

<template>
  <div ref="area">
    <div class="filters" role="search">
      <input ref="search" type="search" aria-label="Filter by title or key" placeholder="Title or key" :maxlength="longestFilterText" @input="typed.write(valueIn($event))" @keydown.enter="typed.flush()" />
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
    <div ref="around" class="columns">
      <section v-for="{ place, all, lines, count } in columns" :key="place" :aria-label="placeNames[place]" :data-place="place" class="column">
        <h3>{{ placeNames[place] }} <span>({{ count }})</span></h3>
        <p v-if="!lines.length && !(place === 'done' && (found.isLooking || found.problem))" class="empty">No cards.</p>
        <p v-if="place === 'done'" class="lookingInDone" role="status">{{ found.isLooking ? "Looking in Done…" : "" }}</p>
        <ColumnCards :lines="all" :visible="visible" :prefix="prefix" :bot-name="botName" :epic-names="epicNames" :limited="limited" :is-paused="isPaused" @open="(number) => emit('open', number)" @press="press" @take="take" />
        <button v-if="place === 'done' && doneLeft > 0" type="button" class="link" @click="model.showMoreDone(doneOnPage)">Show more ({{ doneLeft }} older)</button>
        <p v-if="place === 'done' && found.problem" class="problem" role="alert">{{ found.problem }} <button type="button" class="link" @click="lookAgain">Try again</button></p>
      </section>
      <div ref="outline" class="outline" hidden aria-hidden="true"></div>
    </div>
    <p class="details hint">Arrows go from card to card. Alt with an arrow moves the card.</p>
  </div>
</template>
