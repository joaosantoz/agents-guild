<script setup lang="ts">
import { computed, nextTick, onUnmounted, shallowRef, useTemplateRef } from "vue";
import { holdPlace } from "../holding.ts";
import { holdReading } from "../reading.ts";
import { draggedTo, keyedTo, type ListSize, onlyPictures, sizeText, usual } from "./width.ts";

const { size, most } = defineProps<{ readonly size: ListSize; readonly most: number }>();
// `small` is for the middle of a drag, and isn't saved.
const emit = defineEmits<{ small: [isSmall: boolean]; choose: [size: ListSize]; toggle: [] }>();

const millisecondsAfterKeys = 300;

const edge = useTemplateRef("edge");
const inHand = shallowRef<ListSize | null>(null);
const shown = computed(() => inHand.value ?? size);
const page = (): HTMLElement | null => edge.value?.closest<HTMLElement>(".app") ?? null;

// The terminal and the file keep their size until the end, so a program in a terminal draws again only once.
let app: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
function holdBeside(): void {
  clearTimeout(timer);
  app = page();
  if (!app || "holds" in app.dataset) return;
  const beside = [...app.querySelectorAll<HTMLElement>(":scope > :is(.terminals, .file)")].find((one) => one.checkVisibility());
  if (!beside) return;
  app.style.setProperty("--beside", `${beside.getBoundingClientRect().width}px`);
  app.dataset["holds"] = "";
}
function letGo(): void {
  clearTimeout(timer);
  delete app?.dataset["holds"];
  app?.style.removeProperty("--beside");
}

const read = new Set<HTMLElement>();
let drag: { readonly pointer: number; readonly from: number; readonly before: ListSize; at: number; frame: number } | null = null;

function follow(): void {
  if (!drag) return;
  drag.frame = 0;
  const last = shown.value;
  const next = draggedTo(drag.at - drag.from, last, most);
  if (next.isSmall === last.isSmall && next.width === last.width) return;
  inHand.value = next;
  app?.style.setProperty("--hand", `${next.width}px`);
  if (next.isSmall !== last.isSmall) emit("small", next.isSmall);
}

const areaInView = () => [...(app?.querySelectorAll<HTMLElement>("main .entries") ?? [])].find((one) => one.checkVisibility());

// What is read is always drawn, because the browser can't say where a paragraph is in a message that it left out.
function markRead(): void {
  const area = areaInView();
  if (!area) return;
  const view = area.getBoundingClientRect();
  for (const entry of area.querySelectorAll<HTMLElement>(".entry")) {
    const { top, bottom } = entry.getBoundingClientRect();
    if (bottom <= view.top || top >= view.bottom) continue;
    entry.dataset["read"] = "";
    read.add(entry);
  }
}

const isAtEndOf = (area: HTMLElement) => area.scrollHeight - area.scrollTop - area.clientHeight < 1;

let stopHolding: (() => void) | null = null;

// A message out of view keeps the height that it had when it was last left out, which can be of another width, and gets
// its own when it comes into view. The observer hears both in the same frame, before anything is seen.
function leaveOut(): void {
  const area = areaInView();
  let moved = area && holdReading(area);
  let isAtEnd = area !== undefined && isAtEndOf(area);
  markRead();
  if (app) app.dataset["dragged"] = "";
  const inside = area?.firstElementChild;
  if (!area || !moved || !inside) return;
  const observer = new ResizeObserver(() => {
    // Whoever is at the end is kept there by the conversation itself, and a scroll that isn't needed costs a frame.
    const went = isAtEnd || !moved ? 0 : moved();
    if (Math.abs(went) >= 1) area.scrollTop += went;
  });
  observer.observe(inside);
  // The wheel works in the middle of a drag, and from then on another line is read. The page has already put the line
  // of its own scrolls back in its place.
  const scrolled = (): void => {
    if (!isAtEnd && moved && Math.abs(moved()) < 1) return;
    isAtEnd = isAtEndOf(area);
    if (isAtEnd) return;
    moved = holdReading(area);
    markRead();
  };
  area.addEventListener("scroll", scrolled, { passive: true });
  stopHolding = () => {
    observer.disconnect();
    area.removeEventListener("scroll", scrolled);
  };
}

function take(event: PointerEvent): void {
  if (event.button !== 0 || event.ctrlKey || drag || !edge.value) return;
  edge.value.setPointerCapture(event.pointerId);
  holdBeside();
  leaveOut();
  drag = { pointer: event.pointerId, from: event.clientX - (size.isSmall ? onlyPictures : size.width), before: size, at: event.clientX, frame: 0 };
  document.addEventListener("keydown", press, { capture: true });
  window.addEventListener("blur", giveUp);
}

function move({ pointerId, clientX }: PointerEvent): void {
  if (drag?.pointer !== pointerId) return;
  drag.at = clientX;
  drag.frame ||= requestAnimationFrame(follow);
}

function end(isKept: boolean): void {
  if (!drag) return;
  const { before, frame } = drag;
  cancelAnimationFrame(frame);
  stopHolding?.();
  stopHolding = null;
  // Before the last step, which moves what is read until the page puts it back.
  const area = areaInView();
  const moved = area && holdReading(area);
  const isAtEnd = area !== undefined && isAtEndOf(area);
  if (isKept) follow();
  const last = inHand.value;
  drag = null;
  inHand.value = null;
  document.removeEventListener("keydown", press, { capture: true });
  window.removeEventListener("blur", giveUp);
  const finish = (): Promise<void> => {
    delete app?.dataset["dragged"];
    read.forEach((entry) => delete entry.dataset["read"]);
    read.clear();
    // The page gives the new width in the same frame.
    app?.style.removeProperty("--hand");
    if (last && isKept) emit("choose", last.isSmall ? { ...last, width: before.width } : last);
    else if (last) emit("small", before.isSmall);
    letGo();
    return nextTick();
  };
  // The messages outside the view get their new height only now.
  if (!area || !moved) return void finish();
  void holdPlace(area, isAtEnd, () => (area.scrollTop = area.scrollHeight), finish, moved);
}
const giveUp = (): void => end(false);
const release = ({ pointerId }: PointerEvent): void => {
  if (drag?.pointer === pointerId) end(true);
};

function press(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  giveUp();
}

function key(event: KeyboardEvent): void {
  if (drag || event.ctrlKey || event.metaKey || event.altKey) return;
  const next = event.key === "Enter" ? null : keyedTo(event.key, event.shiftKey, size, most);
  if (!next && event.key !== "Enter") return;
  event.preventDefault();
  holdBeside();
  timer = setTimeout(letGo, millisecondsAfterKeys);
  if (next) emit("choose", next);
  else emit("toggle");
}

onUnmounted(() => {
  giveUp();
  letGo();
});
</script>

<template>
  <div ref="edge" class="edge" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Width of the list" :aria-valuemin="onlyPictures" :aria-valuemax="most" :aria-valuenow="shown.isSmall ? onlyPictures : shown.width" :aria-valuetext="sizeText(shown)" @mousedown.prevent @pointerdown="take" @pointermove="move" @pointerup="release" @pointercancel="giveUp" @lostpointercapture="giveUp" @dblclick="emit('choose', { isSmall: false, width: Math.min(usual, most) })" @keydown="key"></div>
</template>
