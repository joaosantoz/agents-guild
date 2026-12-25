<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { shownFileLine } from "../permissions/command-text.ts";
import CommandLine from "../permissions/CommandLine.vue";
import { heightsOf, rowsOf } from "./rows.ts";

const { text, wanted, label } = defineProps<{ readonly text: string; readonly wanted: number | null; readonly label: string }>();

const lineHeight = 20;
const drawnAround = 400;
// Drawing rows of another height than the guess can bring others into view.
const mostCorrections = 4;

const area = useTemplateRef("area");
const letters = useTemplateRef("letters");
const block = useTemplateRef("block");
const rows = computed(() => rowsOf(text));
const drawn = shallowRef<{ readonly first: number; readonly last: number }>({ first: 0, last: -1 });
const top = ref(0);
const total = ref(0);
let heights = heightsOf(0, () => 0);
let width = 0;

const shown = computed(() => Array.from({ length: drawn.value.last - drawn.value.first + 1 }, (_, index) => {
  const row = drawn.value.first + index;
  const line = rows.value.lineOf(row);
  return { row, line, number: rows.value.isFirst(row) ? String(line) : "", pieces: shownFileLine(rows.value.textOf(row)) };
}));
const digits = computed(() => Math.max(3, String(rows.value.lines).length));

function guessHeights(): void {
  const wide = (letters.value?.getBoundingClientRect().width ?? 0) / 10;
  const columns = Math.max(1, Math.floor((width - (digits.value + 5) * wide) / (wide || 1)));
  heights = heightsOf(rows.value.count, (row) => lineHeight * Math.max(1, Math.ceil(rows.value.lengthOf(row) / columns)));
  total.value = heights.total();
}

// Says if a drawn row had another height than the guess, and keeps the first row of the view where it was.
function correct(element: HTMLElement): boolean {
  const first = heights.rowAt(element.scrollTop);
  const before = heights.topOf(first);
  let hasChanged = false;
  [...(block.value?.children ?? [])].forEach((child, index) => {
    if (heights.set(drawn.value.first + index, child.getBoundingClientRect().height)) hasChanged = true;
  });
  if (!hasChanged) return false;
  total.value = heights.total();
  top.value = heights.topOf(drawn.value.first);
  const moved = heights.topOf(first) - before;
  if (moved) element.scrollTop += moved;
  return true;
}

function drawNear(element: HTMLElement): boolean {
  const first = heights.rowAt(element.scrollTop - drawnAround);
  const last = Math.min(rows.value.count - 1, heights.rowAt(element.scrollTop + element.clientHeight + drawnAround));
  top.value = heights.topOf(first);
  if (first === drawn.value.first && last === drawn.value.last) return false;
  drawn.value = { first, last };
  return true;
}

async function draw(place: (element: HTMLElement) => void = () => {}): Promise<void> {
  for (let time = 0; time < mostCorrections; time += 1) {
    const element = area.value;
    if (!element?.clientHeight) return;
    place(element);
    drawNear(element);
    await nextTick();
    if (!area.value || !correct(area.value)) break;
  }
  // The place depends on the heights that were corrected last.
  if (area.value) place(area.value);
}

const look = () => void draw();

function toWanted(element: HTMLElement): void {
  if (wanted === null) return;
  const row = rows.value.firstOf(Math.min(wanted, rows.value.lines));
  element.scrollTop = heights.topOf(row) - (element.clientHeight - lineHeight) / 2;
}

// The first row in view stays there when the width or the text changes.
function keepPlace(change: () => void): void {
  const element = area.value;
  if (!element) return;
  const row = heights.rowAt(element.scrollTop);
  const inside = element.scrollTop - heights.topOf(row);
  change();
  drawn.value = { first: 0, last: -1 };
  void draw().then(() => draw((one) => (one.scrollTop = heights.topOf(Math.min(row, rows.value.count - 1)) + inside)));
}

const observer = new ResizeObserver(() => {
  const next = area.value?.clientWidth ?? 0;
  if (!next || next === width) return look();
  const isFirst = width === 0;
  width = next;
  if (!isFirst) return keepPlace(guessHeights);
  guessHeights();
  void draw(toWanted);
});
onMounted(() => area.value && observer.observe(area.value));
onUnmounted(() => observer.disconnect());
watch(() => text, () => keepPlace(guessHeights), { flush: "post" });

// Between two parts of the same line there is no line break in the file, so none goes to the clipboard.
function copy(event: ClipboardEvent): void {
  const selection = getSelection();
  if (!selection?.rangeCount || !event.clipboardData || !block.value) return;
  const range = selection.getRangeAt(0);
  const copied = [...block.value.children].flatMap((child, index) => {
    const code = child.querySelector("code");
    if (!code || !range.intersectsNode(code)) return [];
    const own = document.createRange();
    own.selectNodeContents(code);
    if (code.contains(range.startContainer)) own.setStart(range.startContainer, range.startOffset);
    if (code.contains(range.endContainer)) own.setEnd(range.endContainer, range.endOffset);
    return [{ words: own.toString(), isFirst: rows.value.isFirst(drawn.value.first + index) }];
  });
  if (copied.length < 2) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", copied.map(({ words, isFirst }, index) => `${isFirst && index ? "\n" : ""}${words}`).join(""));
}

defineExpose({ focus: () => area.value?.focus({ preventScroll: true }) });
</script>

<template>
  <div ref="area" class="fileBody" tabindex="0" role="region" :aria-label="label" @scroll.passive="look" @copy="copy">
    <span ref="letters" class="fileLetters" aria-hidden="true">0000000000</span>
    <div class="fileRows" :style="{ height: `${total}px`, '--digits': digits }">
      <div ref="block" :style="{ top: `${top}px` }">
        <div v-for="{ row, line, number, pieces } in shown" :key="row" class="fileLine" :class="{ isWanted: line === wanted }" :data-line="number"><code><CommandLine :pieces="pieces" /></code></div>
      </div>
    </div>
  </div>
</template>
