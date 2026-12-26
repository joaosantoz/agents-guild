<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef, watch } from "vue";
import type { ShownChange } from "./changes.ts";

// "next" receives the focus when the line leaves with its button.
const { change, undo, next } = defineProps<{ readonly change: ShownChange | null; readonly of: string; readonly problem: string | null; readonly isLocked: boolean; readonly undo: (change: number) => Promise<boolean>; readonly next: () => HTMLElement | null | undefined }>();

const id = useId();
const isOpen = ref(false);
const status = ref("");
const button = useTemplateRef("button");

watch(() => change?.id, () => (isOpen.value = false));

// After an undo the change before it has the same button, so one press that goes on would undo that one too.
// The focus can also go to another button, which a held Enter would press.
function holdEnter(event: KeyboardEvent): void {
  if (event.key !== "Enter") return;
  if (event.repeat) return event.preventDefault();
  const letGo = new AbortController();
  const options = { capture: true, signal: letGo.signal };
  document.addEventListener("keydown", (later) => {
    if (later.key !== "Enter") return;
    if (later.repeat) later.preventDefault();
    else letGo.abort();
  }, options);
  document.addEventListener("keyup", ({ key }) => key === "Enter" && letGo.abort(), options);
}

// The second click of a double one has 2 in its detail, at the pace of the system of the user.
async function press({ detail }: MouseEvent): Promise<void> {
  if (!change || detail > 1) return;
  const from = document.activeElement;
  const dialog = button.value?.closest("dialog") ?? null;
  status.value = "";
  const isDone = await undo(change.id);
  if (isDone) status.value = "Undone.";
  await nextTick();
  // Who went on to another control keeps the focus there.
  if ([from, dialog, document.body, null].includes(document.activeElement)) (button.value ?? next())?.focus();
}
</script>

<template>
  <div v-if="change" class="changeLine">
    <p>
      <span>{{ change.text }}</span>{{ " " }}
      <template v-if="change.before !== null"><button type="button" class="link" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" @click="isOpen = !isOpen">{{ isOpen ? "Hide the one before" : "Show the one before" }}</button>{{ " " }}</template>
      <button ref="button" type="button" class="link" :aria-label="`Undo the change of ${of}`" :disabled="isLocked" @keydown="holdEnter" @click="press">Undo</button>
    </p>
    <p v-if="isOpen && change.before !== null" :id="id" class="textBefore">{{ change.before }}</p>
  </div>
  <p v-if="problem" class="problem changeProblem" role="alert">{{ problem }}</p>
  <p class="hidden" role="status">{{ status }}</p>
</template>
