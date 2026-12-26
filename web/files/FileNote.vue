<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import type { SentFile } from "../images/sent-files.ts";
import CopyPath from "./CopyPath.vue";
import { anchorOf } from "./opening.ts";
import type { Note } from "./provided.ts";

const { note } = defineProps<{ readonly note: Note }>();
// `leave` also gives up the file that is still being opened.
const emit = defineEmits<{ again: []; here: []; hide: []; leave: []; remove: [file: SentFile] }>();

const [gap, edge] = [6, 8];
const box = useTemplateRef("box");
const place = ref({ top: "0px", left: "0px" });

function setPlace(): void {
  const own = box.value;
  const around = own?.offsetParent?.getBoundingClientRect();
  const path = [...anchorOf(note).getClientRects()].at(-1);
  if (!own || !around || !path) return emit("hide");
  const { offsetHeight: height, offsetWidth: width } = own;
  // Below the path, or above it when the box would cover the field.
  const field = anchorOf(note).closest(".conversation")?.querySelector(".foot")?.getBoundingClientRect().top ?? around.bottom;
  const hasSpaceBelow = path.bottom + gap + height <= field;
  const top = hasSpaceBelow ? path.bottom + gap : path.top - gap - height;
  const left = Math.max(edge, Math.min(path.left - around.left, around.width - width - edge));
  place.value = { top: `${Math.max(edge, top - around.top) + (own.offsetParent?.scrollTop ?? 0)}px`, left: `${left}px` };
}

const isInside = (target: EventTarget | null) => target instanceof Node && Boolean(box.value?.contains(target));

function press(event: PointerEvent): void {
  if (!isInside(event.target) && !(event.target instanceof Node && anchorOf(note).contains(event.target))) emit("hide");
}

function scroll(event: Event): void {
  if (!isInside(event.target)) emit("hide");
}

function typed(event: KeyboardEvent): void {
  const anchor = anchorOf(note);
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    emit("leave");
    return anchor.focus({ preventScroll: true });
  }
  if (event.key !== "Tab") return;
  // The box comes right after its path in the order of the keyboard, although it is drawn over the conversation.
  const buttons = [...(box.value?.querySelectorAll("button") ?? [])];
  const at = buttons.findIndex((button) => button === document.activeElement);
  const isOnPath = anchor.contains(document.activeElement);
  if (isOnPath && !event.shiftKey && buttons[0]) {
    event.preventDefault();
    buttons[0].focus();
  } else if (at === 0 && event.shiftKey) {
    event.preventDefault();
    anchor.focus({ preventScroll: true });
  } else if (at === buttons.length - 1 && at >= 0 && !event.shiftKey) anchor.focus({ preventScroll: true });
}

const hide = () => emit("hide");

// The box leaves with its buttons, so the focus goes back to the path first.
function tryAgain(): void {
  anchorOf(note).focus({ preventScroll: true });
  emit("again");
}

function openHere(): void {
  anchorOf(note).focus({ preventScroll: true });
  emit("here");
}

watch(() => note, () => nextTick(setPlace));
onMounted(() => {
  setPlace();
  document.addEventListener("pointerdown", press, { capture: true });
  document.addEventListener("scroll", scroll, { capture: true, passive: true });
  document.addEventListener("keydown", typed, { capture: true });
  window.addEventListener("resize", hide);
});
onUnmounted(() => {
  document.removeEventListener("pointerdown", press, { capture: true });
  document.removeEventListener("scroll", scroll, { capture: true });
  document.removeEventListener("keydown", typed, { capture: true });
  window.removeEventListener("resize", hide);
});
</script>

<template>
  <div ref="box" class="fileNote" :style="place">
    <template v-if="'sent' in note">
      <p :role="note.sent.text ? 'alert' : 'status'">{{ note.sent.text ?? "Opening…" }}</p>
      <div v-if="note.sent.canDelete" class="actions"><button type="button" class="small" @click="emit('remove', note.sent.canDelete)">Delete…</button></div>
    </template>
    <p v-else-if="!note.refused" role="status">Opening…</p>
    <template v-else>
      <p class="problem" role="alert">{{ note.refused.message }}</p>
      <div class="actions">
        <button v-if="note.refused.canTryAgain" type="button" class="small" @click="tryAgain">Try again</button>
        <button v-if="note.canOpenHere && !anchorOf(note).closest('dialog')" type="button" class="small" @click="openHere">Open here</button>
        <CopyPath :path="note.asked.file.path" />
      </div>
    </template>
  </div>
</template>
