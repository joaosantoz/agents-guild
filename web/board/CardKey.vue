<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import { boxPlace } from "./card-box.ts";
import { keyBox, shownKey } from "./shown-key.ts";
import { placeNames } from "./text.ts";

// A `button` breaks like a box in the middle of a text, and leaves the comma after it alone on the next line. So the key is a `span`.
const { text, label } = defineProps<{ readonly text: string; readonly label: CardLabel }>();
const emit = defineEmits<{ open: [label: CardLabel] }>();

const key = useTemplateRef("key");
const box = useTemplateRef("box");
const isShown = computed(() => key.value !== null && shownKey.value === key.value);
// What is outside an open dialog doesn't answer to the pointer.
const host = computed(() => (isShown.value && key.value?.closest("dialog")) || document.body);
const isMouse = ({ pointerType }: PointerEvent): boolean => pointerType !== "touch";

function open(): void {
  keyBox.hide();
  emit("open", label);
}

function press(event: KeyboardEvent): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) open();
}

function focus(): void {
  if (!key.value?.matches(":focus-visible")) return;
  // The browser scrolls to what receives the focus, and a scroll closes the box: it opens after that.
  requestAnimationFrame(() => key.value && document.activeElement === key.value && keyBox.show(key.value));
}

function point(event: PointerEvent): void {
  if (key.value && isMouse(event)) keyBox.point(key.value);
}

function leave(event: PointerEvent): void {
  if (isMouse(event) && !(isShown.value && key.value?.matches(":focus-visible"))) keyBox.leave();
}

const drop = (): void => void (key.value && keyBox.drop(key.value));

let placed: DOMRect | undefined;
function place(): void {
  const line = key.value?.getBoundingClientRect();
  if (!box.value || !line) return;
  placed = line;
  if (!box.value.matches(":popover-open")) box.value.showPopover();
  const { left, top } = boxPlace(line, box.value.getBoundingClientRect(), { width: document.documentElement.clientWidth, height: window.innerHeight });
  Object.assign(box.value.style, { left: `${left}px`, top: `${top}px` });
}

function escape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.isComposing) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  keyBox.hide();
}

// The board behind an open card, or a terminal, can scroll while the key stays in its place.
function scroll(): void {
  const now = key.value?.getBoundingClientRect();
  if (now?.left !== placed?.left || now?.top !== placed?.top) keyBox.hide();
}

watch(isShown, (isOpen, _, onCleanup) => {
  if (!isOpen) return;
  const own = new AbortController();
  onCleanup(() => own.abort());
  const options = { capture: true, signal: own.signal };
  window.addEventListener("keydown", escape, options);
  window.addEventListener("scroll", scroll, options);
  window.addEventListener("resize", keyBox.hide, options);
});
watch(() => [isShown.value, label.title, label.place], () => isShown.value && void nextTick(place));
onDeactivated(drop);
onBeforeUnmount(drop);
</script>

<template>
  <span ref="key" role="button" tabindex="0" class="mention" :aria-description="`${label.title}. ${placeNames[label.place]}`" @click="open" @keydown="press" @focus="focus" @blur="drop" @pointerenter="point" @pointerleave="leave">{{ text }}</span>
  <Teleport v-if="isShown" :to="host">
    <div ref="box" class="cardBox" popover="manual" aria-hidden="true" @pointerenter="keyBox.stay" @pointerleave="leave">
      <p>{{ label.title }}</p>
      <p class="place">{{ placeNames[label.place] }}</p>
    </div>
  </Teleport>
</template>
