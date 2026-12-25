<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLineView } from "../../contract/board.ts";
import { lastChoice } from "../last-choice.ts";
import { suggested } from "../suggestions/model.ts";
import { type Place, placeOf, scrolledTo } from "../suggestions/place.ts";
import type { BoardModel, Opened } from "./model.ts";
import { namesCard, wantedCard } from "./wait-list.ts";

const { model, card, prefix } = defineProps<{ readonly model: BoardModel; readonly card: Opened; readonly prefix: string }>();

const field = useTemplateRef("field");
const list = useTemplateRef("list");
const lines = shallowRef<readonly CardLineView[]>([]);
const readProblem = shallowRef("");
const isOpen = shallowRef(false);
const selected = shallowRef(0);
const place = shallowRef<Place | null>(null);
const fieldHeight = shallowRef(0);
let reading: Promise<void> | null = null;
let hasChosen = false;

const wantedNow = () => wantedCard(written.value, lines.value, { prefix, number: card.number, waitsFor: card.waitsFor });
const isLocked = computed(() => card.isSending || card.isGone);
const written = computed(() => card.wait.text);
const items = computed(() => {
  const query = written.value.trim();
  if (!isOpen.value || !query || isLocked.value) return [];
  const hidden = new Set([card.number, ...card.waitsFor.map(({ number }) => number)]);
  return suggested(query, lines.value.filter(({ number }) => !hidden.has(number)), { cardPrefix: prefix, rooms: [] });
});
const position = computed(() => {
  const maxHeight = place.value ? `${place.value.height}px` : undefined;
  return place.value?.isAbove ? { maxHeight, bottom: "calc(100% + 4px)" } : { maxHeight, top: `${fieldHeight.value + 4}px` };
});

async function readCards(): Promise<void> {
  const read = await model.cardsOfProject();
  readProblem.value = read ? "" : "The cards can't be read now.";
  if (read) lines.value = read;
}

function write(event: Event): void {
  if (!written.value) reading = readCards();
  model.writeWait((event.target as HTMLInputElement).value);
  selected.value = 0;
  hasChosen = false;
  isOpen.value = true;
}

async function add(number: number): Promise<void> {
  isOpen.value = false;
  const isLast = lastChoice.hold();
  await model.addWait(number, `${prefix}-${number}`);
  await nextTick();
  if (isLast()) field.value?.focus();
}

async function submit(): Promise<void> {
  if (isLocked.value) return;
  field.value?.focus();
  if (!written.value.trim()) return;
  const asked = JSON.stringify([model.project.value, card.number, written.value]);
  await (reading ??= readCards());
  // The user may have opened another card or changed the text while the cards were read.
  if (JSON.stringify([model.project.value, model.opened.value?.number, model.opened.value?.wait.text]) !== asked) return;
  const wanted = wantedNow();
  if (wanted.kind === "card") return add(wanted.number);
  isOpen.value = wanted.kind === "several";
  if (wanted.kind === "refused") model.refuseWait(readProblem.value || wanted.problem);
}

function move(step: 1 | -1): void {
  hasChosen = true;
  selected.value = (selected.value + step + items.value.length) % items.value.length;
}

function take(): void {
  const [, digits] = /^card (\d+)$/.exec(items.value[selected.value]?.id ?? "") ?? [];
  if (digits) void add(Number(digits));
}

const keys: Readonly<Record<string, () => void>> = {
  ArrowDown: () => move(1),
  ArrowUp: () => move(-1),
  Enter: () => (hasChosen || !namesCard(wantedNow()) ? take() : void submit()),
  Escape: () => (isOpen.value = false),
};

function press(event: KeyboardEvent): void {
  const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if (event.isComposing || !items.value.length || !isPlain || !Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  if (!event.repeat || event.key.startsWith("Arrow")) keys[event.key]?.();
}

function takeAt(index: number): void {
  selected.value = index;
  take();
}

watch([items, selected], async () => {
  if (!items.value.length) {
    place.value = null;
    return;
  }
  await nextTick();
  if (!field.value || !list.value) return;
  fieldHeight.value = field.value.offsetHeight;
  place.value = placeOf(field.value.getBoundingClientRect(), window.innerHeight, list.value.scrollHeight + list.value.offsetHeight - list.value.clientHeight, place.value?.isAbove ?? false);
  await nextTick();
  const line = list.value?.querySelector<HTMLElement>("[aria-selected=true]");
  if (line && list.value) list.value.scrollTop = scrolledTo({ top: line.offsetTop, height: line.offsetHeight }, { top: list.value.scrollTop, height: list.value.clientHeight });
});
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form class="addWait" aria-label="Add a card to wait for" @submit.prevent="submit">
    <label for="wait-field">Add a card</label>
    <div class="suggesting">
      <input
        id="wait-field"
        ref="field"
        :value="written"
        placeholder="Key or title"
        maxlength="200"
        autocomplete="off"
        role="combobox"
        aria-autocomplete="list"
        :readonly="isLocked"
        :aria-expanded="items.length > 0"
        :aria-controls="items.length ? 'wait-list' : undefined"
        :aria-activedescendant="items.length ? `wait-list-${selected}` : undefined"
        :aria-describedby="card.wait.problem ? 'wait-problem' : undefined"
        @keydown="press"
        @input="write"
        @blur="isOpen = false"
      />
      <div v-if="items.length" ref="list" class="suggestions" :style="position" @mousedown.prevent>
        <ul id="wait-list" role="listbox" aria-label="Cards">
          <li v-for="(item, index) in items" :id="`wait-list-${index}`" :key="item.id" role="option" :aria-selected="index === selected" @mousedown.prevent="takeAt(index)">
            <span class="name">{{ item.name }}</span>
            <span class="details">{{ item.details }}</span>
          </li>
        </ul>
      </div>
    </div>
    <button type="submit" :disabled="isLocked">Add</button>
  </form>
  <p v-if="card.wait.problem" id="wait-problem" class="problem" role="alert">{{ card.wait.problem }}</p>
</template>
