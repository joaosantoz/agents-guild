<script setup lang="ts">
import { computed, onMounted, onUnmounted, useTemplateRef } from "vue";
import { boxPlace } from "./card-box.ts";

const { anchor, text, canTryAgain } = defineProps<{ readonly anchor: Element | null; readonly text: string; readonly canTryAgain: boolean }>();
const emit = defineEmits<{ again: []; hide: [] }>();

const box = useTemplateRef("box");
// What is outside an open dialog doesn't answer to the pointer.
const host = computed(() => anchor?.closest("dialog[open]") ?? document.body);

const isInside = (target: EventTarget | null): boolean => target instanceof Node && Boolean(box.value?.contains(target));
const giveFocusBack = (): void => void (anchor instanceof HTMLElement && anchor.focus({ preventScroll: true }));

function leave(event: Event): void {
  if (!isInside(event.target)) emit("hide");
}

function press(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    giveFocusBack();
    return emit("hide");
  }
  // The box comes right after its link in the order of the keyboard.
  const button = box.value?.querySelector("button");
  if (event.key !== "Tab" || !button) return;
  const isFromLink = document.activeElement === anchor && !event.shiftKey;
  if (isFromLink) {
    event.preventDefault();
    button.focus();
  } else if (isInside(document.activeElement)) {
    if (event.shiftKey) event.preventDefault();
    giveFocusBack();
  }
}

function tryAgain(): void {
  giveFocusBack();
  emit("again");
}

const listening = new AbortController();
onMounted(() => {
  if (!box.value) return;
  box.value.showPopover();
  const line = anchor?.isConnected ? anchor.getBoundingClientRect() : new DOMRect(window.innerWidth / 2, window.innerHeight / 3);
  const size = box.value.getBoundingClientRect();
  const page = { width: document.documentElement.clientWidth, height: window.innerHeight };
  const { left, top: above } = boxPlace(line, size, page);
  const below = line.bottom + 6;
  Object.assign(box.value.style, { left: `${left}px`, top: `${below + size.height <= page.height ? below : above}px` });
  const options = { capture: true, signal: listening.signal };
  document.addEventListener("pointerdown", leave, options);
  document.addEventListener("scroll", leave, options);
  window.addEventListener("keydown", press, options);
  window.addEventListener("resize", leave, options);
});
onUnmounted(() => listening.abort());
</script>

<template>
  <Teleport :to="host">
    <div ref="box" class="cardNote" popover="manual">
      <p class="problem" role="alert">{{ text }}</p>
      <div v-if="canTryAgain" class="actions"><button type="button" class="small" @click="tryAgain">Try again</button></div>
    </div>
  </Teleport>
</template>
