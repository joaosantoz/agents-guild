<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from "vue";
import { lastChoice } from "../last-choice.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import type { CheckAnswer } from "../../contract/checks.ts";
import { savedText } from "./check-text.ts";
import CheckDialog from "./CheckDialog.vue";
import CommandBox from "./CommandBox.vue";
import type { BoardModel, Opened } from "./model.ts";
import { isRunGoingOn } from "./work.ts";

const { model, card, cardKey, botName } = defineProps<{ readonly model: BoardModel; readonly card: Opened; readonly cardKey: string; readonly botName: string | null }>();

const section = useTemplateRef("section");
const asked = shallowRef<CheckAnswer | null>(null);
const removed = shallowRef<{ readonly id: number; readonly command: string } | null>(null);
const isReading = ref(false);
const bot = computed(() => botName ?? "the bot");
const isLocked = computed(() => card.isSending || card.isGone || isReading.value);
const saved = computed(() => (card.check.kind === "read" ? savedText(card.check, bot.value) : null));

function focusFirst(): void {
  (section.value?.querySelector<HTMLElement>("button:not(:disabled)") ?? section.value?.querySelector("h3"))?.focus();
}

async function readAgain(): Promise<void> {
  isReading.value = true;
  await model.refresh();
  isReading.value = false;
}

// The folder may have changed without a notice of the server.
async function open(): Promise<void> {
  const isLast = lastChoice.hold();
  await readAgain();
  if (!isLast()) return;
  const check = model.opened.value?.check;
  if (check?.kind === "read" && check.place.kind === "folder") asked.value = check;
  else {
    await nextTick();
    focusFirst();
  }
}

async function tryAgain(): Promise<void> {
  await readAgain();
  await nextTick();
  focusFirst();
}

async function closed(): Promise<void> {
  asked.value = null;
  await nextTick();
  focusFirst();
}

function askToRemove(): void {
  if (card.check.kind === "read") removed.value = card.check.check;
}

async function remove(): Promise<void> {
  const seen = removed.value;
  removed.value = null;
  if (!seen) return;
  await model.removeCheck(seen.id);
  await nextTick();
  focusFirst();
}

defineExpose({ focusFirst });
</script>

<template>
  <section ref="section" class="savedCheck" aria-labelledby="check-title">
    <h3 id="check-title" tabindex="-1">Check</h3>
    <template v-if="!saved">
      <p class="problem">The app can't read the Check of this card now.</p>
      <div class="actions">
        <button type="button" :disabled="isLocked" @click="tryAgain">Try again</button>
      </div>
    </template>
    <template v-else>
      <p v-if="saved.text" class="details">{{ saved.text }}</p>
      <p v-if="saved.review" class="error">{{ saved.review }}</p>
      <CommandBox v-if="saved.command !== null" :text="saved.command" label="Command of the Check" />
      <p v-if="saved.place" class="details">{{ saved.place }}</p>
      <p v-if="saved.command !== null && isRunGoingOn(card.work)" class="details">A change is for the next run. If you remove it, this run ends without a Check, and needs you.</p>
      <div v-if="saved.change || saved.command !== null" class="actions">
        <button v-if="saved.change" type="button" :class="{ main: saved.review }" :disabled="isLocked" @click="open">{{ saved.change }}</button>
        <button v-if="saved.command !== null" type="button" :disabled="isLocked" @click="askToRemove">Remove…</button>
      </div>
    </template>
    <CheckDialog v-if="asked" :model="model" :opened="asked" :place="`${card.card.project} ${card.number}`" :card-key="cardKey" :bot="bot" :is-sending="card.isSending" @close="closed" />
    <ConfirmDialog v-if="removed" :title="`Remove the Check of ${cardKey}?`" :warning="null" :text="`Then the word of ${bot} is enough to move the card to Done.`" action="Remove" :refusal="null" :is-sending="card.isSending" @confirm="remove" @close="removed = null">
      <CommandBox :text="removed.command" label="Command of the Check" />
    </ConfirmDialog>
  </section>
</template>
