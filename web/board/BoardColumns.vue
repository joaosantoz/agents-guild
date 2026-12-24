<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";
import { type BoardListAnswer, type CardPlace, cardPlaces, cardPriorities } from "../../contract/board.ts";
import { everything, type Filter, filtered, isFiltering } from "./filter.ts";
import type { BoardModel } from "./model.ts";
import { type Direction, dropped, type Move, neighbour, stepped } from "./moves.ts";
import { authorName, type Names, placeNames } from "./text.ts";

const { model, list, prefix, bots, botName } = defineProps<{ readonly model: BoardModel; readonly list: BoardListAnswer; readonly prefix: string; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly botName: Names }>();

const directions: Readonly<Record<string, Direction>> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

const area = useTemplateRef("area");
const filter = ref<Filter>(everything);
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
const doneLeft = computed(() => list.doneCount - list.lines.filter((line) => line.place === "done").length);

function narrow(changes: Partial<Filter>): void {
  filter.value = { ...filter.value, ...changes };
}

const namesOf = ({ bot, approval }: BoardListAnswer["lines"][number]) => `${bot === null ? "" : botName(bot)} ${approval ? authorName(approval.author, botName) : ""}`;
const cardOf = (number: number) => area.value?.querySelector<HTMLButtonElement>(`[data-card="${number}"]`);
const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;
const botIn = (value: string) => (value === "any" || value === "none" ? value : Number(value));

async function move(number: number, target: Move | null): Promise<void> {
  if (!target) return;
  await model.move(number, target);
  await nextTick();
  cardOf(number)?.focus();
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
      <input type="search" :value="filter.text" aria-label="Filter by title or key" placeholder="Title or key" @input="narrow({ text: valueIn($event) })" />
      <select :value="filter.bot" aria-label="Filter by bot" @change="narrow({ bot: botIn(valueIn($event)) })">
        <option value="any">Any bot</option>
        <option value="none">No bot</option>
        <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
      </select>
      <select :value="filter.priority" aria-label="Filter by priority" @change="narrow({ priority: valueIn($event) as Filter['priority'] })">
        <option value="any">Any priority</option>
        <option v-for="priority in cardPriorities" :key="priority">{{ priority }}</option>
      </select>
      <button v-if="isFiltering(filter)" type="button" class="link" @click="filter = everything">Clear</button>
    </div>
    <p v-if="isFiltering(filter) && doneLeft > 0" class="details">The filter doesn't look at the older cards of Done that aren't loaded.</p>
    <div class="columns">
      <section v-for="{ place, all, lines, count } in columns" :key="place" :aria-label="placeNames[place]" class="column" @dragover="hover" @drop="drop($event, place, null)">
        <h3>{{ placeNames[place] }} ({{ count }})</h3>
        <p v-if="!lines.length" class="empty">No cards.</p>
        <ul>
          <li v-for="line in all" v-show="visible.has(line.number)" :key="line.number" v-memo="[line.version, line.approval?.hasChangedSince, namesOf(line), prefix, visible.has(line.number)]" draggable="true" @dragstart="drag($event, line.number)" @dragend="dragged = null" @drop.stop="drop($event, place, line.number)">
            <button type="button" class="card" :data-card="line.number" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" @click="model.open(line.number)" @keydown="press($event, line.number)">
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
    <p class="details">Arrows go from card to card. Alt with an arrow moves the card.</p>
  </div>
</template>
