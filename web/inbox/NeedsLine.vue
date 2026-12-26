<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue";
import { elapsedText } from "../agents/rows.ts";
import Icon from "../Icon.vue";
import { shortElapsed } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { botsOf, faceOf, markOf, nameOf, type Need, nextName, picturesOf, reasonOf, waitText, wholeName } from "./needs.ts";

const { needs, hasOneHere, now, isApple } = defineProps<{ readonly needs: readonly Need[]; readonly hasOneHere: boolean; readonly now: number; readonly isApple: boolean }>();
const emit = defineEmits<{ open: [need: Need]; inbox: []; lost: [] }>();

const id = useId();
const isOpen = ref(false);
const root = useTemplateRef("root");
const list = useTemplateRef("list");
const only = computed(() => (needs.length === 1 ? (needs[0] ?? null) : null));
const text = computed(() => waitText(needs.length, hasOneHere));
const nextText = computed(() => `${nextName(isApple)} goes to the next one`);
const titleOf = ({ shown: { bot, state } }: Need) => [bot, state].filter(Boolean).join(" · ");
const buttons = () => [...(list.value?.querySelectorAll("button") ?? [])];
const isFocused = (element: Element | null | undefined) => element?.contains(document.activeElement) ?? false;

async function show(): Promise<void> {
  isOpen.value = true;
  await nextTick();
  buttons()[0]?.focus();
}

function focusCount(): void {
  root.value?.querySelector<HTMLElement>(".all, .only")?.focus();
}

function close(): void {
  isOpen.value = false;
  focusCount();
}

function choose(act: () => void): void {
  isOpen.value = false;
  act();
}

function press(event: KeyboardEvent): void {
  const all = buttons();
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === "Escape") close();
  else if (step === undefined) return;
  else all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  event.preventDefault();
  event.stopPropagation();
}

function left({ relatedTarget }: FocusEvent): void {
  if (relatedTarget && !root.value?.contains(relatedTarget as Node)) isOpen.value = false;
}

function pressOutside({ target }: PointerEvent): void {
  if (!root.value?.contains(target as Node)) isOpen.value = false;
}
watch(isOpen, (isShown, _, onCleanup) => {
  if (!isShown) return;
  document.addEventListener("pointerdown", pressOutside, { capture: true });
  onCleanup(() => document.removeEventListener("pointerdown", pressOutside, { capture: true }));
});

// The button with the focus can leave with its line, and the focus stays near it.
watch(() => needs, async (after) => {
  const at = isFocused(list.value) ? buttons().indexOf(document.activeElement as HTMLButtonElement) : -1;
  const wasFocused = isFocused(root.value);
  if (after.length < 2) isOpen.value = false;
  await nextTick();
  if (!wasFocused || document.activeElement !== document.body) return;
  if (!needs.length) emit("lost");
  else if (isOpen.value && at !== -1) buttons()[Math.min(at, buttons().length - 1)]?.focus();
  else focusCount();
});
</script>

<template>
  <div ref="root" class="needsPlace" @focusout="left">
    <div v-if="only" class="needsLine">
      <button type="button" class="only" :title="[reasonOf(only), nextText].filter(Boolean).join('\n')" :aria-label="wholeName(only)" @click="emit('open', only)">
        <BotPicture v-for="bot in botsOf(only)" :key="bot" :bot="bot" :size="28" :mark="markOf(only)" :face="faceOf(only)" /><span class="who">{{ only.shown.bot }}</span><span v-if="only.shown.state" class="what">{{ only.shown.state }}</span>
      </button>
    </div>
    <div v-else-if="needs.length" class="needsLine">
      <span class="faces">
        <button v-for="need in picturesOf(needs)" :key="need.bot" type="button" :title="titleOf(need)" :aria-label="nameOf(need)" @click="choose(() => emit('open', need))"><BotPicture :bot="need.bot" :size="28" :mark="markOf(need)" :face="faceOf(need)" /></button>
      </span>
      <button type="button" class="all" :title="nextText" :aria-label="`${needs.length}${text}`" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" @click="isOpen ? close() : show()" @keydown.down.prevent="show"><span>{{ needs.length }}<span class="long">{{ text }}</span></span><Icon name="down" /></button>
    </div>
    <div v-if="isOpen" :id="id" ref="list" class="needsList" role="group" aria-label="Who waits for you" @keydown="press">
      <button v-for="need in needs" :key="need.key" type="button" @click="choose(() => emit('open', need))">
        <BotPicture v-if="need.bots?.length !== 0" :bot="need.bot" :size="36" :mark="markOf(need)" :face="faceOf(need)" />
        <span class="need">
          <span class="needTitle"><span class="whole">{{ titleOf(need) }}</span> <span class="when">{{ shortElapsed(elapsedText(now - need.sinceMilliseconds)) }}</span></span>
          <span v-if="reasonOf(need)" class="reason">{{ reasonOf(need) }}</span>
        </span>
      </button>
      <button type="button" class="toInbox" @click="choose(() => emit('inbox'))">Open the Inbox</button>
    </div>
  </div>
</template>
