<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import BotPicture from "../list/BotPicture.vue";
import type { CrashState } from "./crash-model.ts";
import { canGoOn, type Crash, crashText, crashTitle, lostText } from "./crash-text.ts";
import type { CutRow } from "./crashes.ts";
import type { Action, Place } from "./lines.ts";

// Without a crash only the answer to the last click is left.
const { id, crash, rows, state } = defineProps<{ readonly id: number; readonly line: string; readonly crash: Crash | null; readonly rows: readonly CutRow[]; readonly state: CrashState; readonly refused: { readonly key: string; readonly message: string } | null; readonly isConnected: boolean; readonly isSending: boolean; readonly now: number }>();
const emit = defineEmits<{ toggle: []; goOn: []; close: []; act: [row: string, action: Action]; open: [place: Place] }>();

const mostPictures = 10;
const mostRows = 20;
const slowAfter = 1000;

const root = useTemplateRef("root");
const going = useTemplateRef("going");
const showing = useTemplateRef("showing");
const sentence = useTemplateRef("sentence");
const showsAll = ref(false);
const isSlow = ref(false);
const possible = computed(() => crash?.turns.filter(canGoOn).length ?? 0);
const shown = computed(() => (showsAll.value ? rows : rows.slice(0, mostRows)));

watch(() => state.isSending, (isSending, _, onCleanup) => {
  isSlow.value = false;
  if (!isSending) return;
  const timer = setTimeout(() => (isSlow.value = true), slowAfter);
  onCleanup(() => clearTimeout(timer));
});

async function showMore(): Promise<void> {
  showsAll.value = true;
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>(".cuts > li")[mostRows]?.focus();
}

// The bot that the user turned on here can go on now, and its button is gone.
const turnedOn = ref<number | null>(null);
function act(row: CutRow, action: Action): void {
  if (action.text === "Turn on") turnedOn.value = row.delivery;
  emit("act", row.key, action);
}
watch(() => crash?.turns.some((turn) => turn.delivery === turnedOn.value && canGoOn(turn)) ?? false, async (canNow) => {
  if (!canNow) return;
  turnedOn.value = null;
  await nextTick();
  if (document.activeElement === document.body || root.value?.contains(document.activeElement)) going.value?.focus();
});

// The user can be in another place when the answer arrives.
async function answered(): Promise<void> {
  await nextTick();
  if (document.activeElement !== document.body && !root.value?.contains(document.activeElement)) return;
  (showing.value ?? sentence.value)?.focus();
}
defineExpose({ id, answered });
</script>

<template>
  <li ref="root" class="crash" tabindex="-1" :data-line="line">
    <p ref="sentence" class="said" role="status" tabindex="-1">{{ state.said }}</p>
    <template v-if="crash">
      <div class="crashTop">
        <div class="what">
          <p class="cutTitle">{{ crashTitle(crash, state.said !== null) }}</p>
          <p class="cutText">{{ crashText(crash, now) }}</p>
          <p v-if="state.problem" class="problem" role="alert">{{ state.problem }}</p>
          <p v-if="!state.isOpen" class="cutFaces" aria-hidden="true">
            <BotPicture v-for="turn in crash.turns.slice(0, mostPictures)" :key="turn.delivery" :bot="turn.bot" :size="28" :face="turn.stays === 'botOff' ? 'off' : 'awake'" />
            <span v-if="crash.turns.length > mostPictures" class="cutText">+{{ crash.turns.length - mostPictures }}</span>
          </p>
        </div>
        <div class="cutActions">
          <button ref="showing" type="button" :aria-expanded="state.isOpen" :aria-label="`${state.isOpen ? 'Hide' : 'Show'} the bots that were cut`" @click="emit('toggle')">{{ state.isOpen ? "Hide" : "Show" }}</button>
          <button v-if="possible" ref="going" type="button" class="main" :disabled="!isConnected" :aria-disabled="state.isSending" @click="emit('goOn')">{{ isSlow ? "Continuing…" : `Continue ${possible}` }}</button>
        </div>
      </div>
      <template v-if="state.isOpen">
        <ul class="cuts" aria-label="Bots that were cut">
          <li v-for="row in shown" :key="row.key" tabindex="-1">
            <BotPicture :bot="row.bot" :size="28" :face="row.isOff ? 'off' : 'awake'" />
            <div class="what">
              <p class="cutName"><strong>{{ row.name }}</strong> <span class="cutText">· {{ row.what }}</span></p>
              <p class="cutText cutAbout">{{ row.about }}</p>
              <p v-if="row.reason" class="problem">{{ row.reason }}</p>
              <p v-if="refused?.key === row.key" class="problem" role="alert">{{ refused.message }}</p>
            </div>
            <div v-if="row.place || row.actions.length" class="cutActions">
              <button v-if="row.place" type="button" class="small" @click="emit('open', row.place)">{{ row.placeText }}</button>
              <button v-for="action in row.actions" :key="action.text" type="button" class="small" :disabled="isSending || !isConnected" :aria-label="action.label" @click="act(row, action)">{{ action.text }}</button>
            </div>
          </li>
        </ul>
        <button v-if="shown.length < rows.length" type="button" class="link" @click="showMore">Show more ({{ rows.length - shown.length }})</button>
        <div class="cutEnd">
          <p class="cutText">{{ lostText(crash) }}</p>
          <button type="button" class="small" :disabled="!isConnected" :aria-disabled="state.isSending" @click="emit('close')">Close</button>
        </div>
      </template>
    </template>
  </li>
</template>
