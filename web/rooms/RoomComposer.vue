<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { RoomCallsAnswer } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import type { Given } from "../images/attached.ts";
import { seeingOf } from "../images/seeing.ts";
import { useImages } from "../images/useImages.ts";
import type { Quoted } from "../quote.ts";
import { noteSending } from "../motion/page.ts";
import QuoteLine from "../QuoteLine.vue";
import { createSaving, isBeingSaved, lostText, type SavingStep } from "../saving.ts";
import SavingLine from "../SavingLine.vue";
import type { SuggestedProject } from "../suggestions/model.ts";
import WriteField from "../suggestions/WriteField.vue";
import { createRoomDraft, type Draft } from "./draft.ts";
import type { TalkPlace } from "./place.ts";
import { callsText, type NameOf } from "./text.ts";

const { team, place, isConnected, project, ask, members, nameOf, isOff, bots } = defineProps<{ readonly team: string; readonly isConnected: boolean; readonly place: TalkPlace; readonly project: SuggestedProject; readonly ask: Ask; readonly members: string; readonly nameOf: NameOf; readonly isOff: (bot: number) => boolean; readonly bots: readonly BotView[] }>();
const emit = defineEmits<{ sent: [] }>();

const millisecondsAfterAKey = 150;

const isKept = ref(true);
const kept = keptDraft({ team, kind: place.kind, id: place.id }, () => localStorage, Date.now, (next) => (isKept.value = next));
const actions = createRoomDraft(kept, () => crypto.randomUUID(), (next) => (draft.value = next));
const draft = shallowRef<Draft>(actions.first);
const calls = shallowRef<{ readonly text: string; readonly answer: RoomCallsAnswer } | null>(null);
const problem = ref("");
const step = ref<SavingStep>("none");
const saving = createSaving((next) => (step.value = next));
const isSending = computed(() => isBeingSaved(step.value));
const notSent = ref("");
let asked = 0;
let newestAsk = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

const preview = computed(() => calls.value?.text === draft.value.text && callsText(calls.value.answer, nameOf, isOff, place.kind === "thread"));
const images = useImages({
  ask,
  first: kept.first.images ?? [],
  isConnected: () => isConnected,
  isFixed: () => isSending.value,
  seeing: () => seeingOf((calls.value?.answer.bots ?? []).flatMap((id) => bots.find((bot) => bot.id === id) ?? [])),
  keep: (next) => {
    const hadText = hasMessage.value;
    actions.attach(next);
    if (hadText !== hasMessage.value) void askWhoAnswers();
  },
});
const hasMessage = computed(() => draft.value.text.trim() !== "" || draft.value.images.length > 0);
const canSend = computed(() => isConnected && !isSending.value && hasMessage.value && images.canSend.value);

// Who waits for an answer finds the one of the newest question.
function askWhoAnswers(): Promise<void> {
  newestAsk = askForCalls();
  return newestAsk;
}

async function askForCalls(): Promise<void> {
  asked += 1;
  const current = asked;
  const { text } = draft.value;
  if (!hasMessage.value) {
    calls.value = null;
    return;
  }
  const sent = await place.calls(text);
  if (current !== asked) return newestAsk;
  problem.value = sent.kind === "done" ? "" : sent.message;
  if (sent.kind === "done") calls.value = { text, answer: sent.answer };
}

function write(text: string): void {
  actions.write(text);
  if (!isSending.value) saving.end();
  problem.value = "";
  clearTimeout(timer);
  timer = setTimeout(askWhoAnswers, millisecondsAfterAKey);
}

const field = useTemplateRef("field");
function reply(quote: Quoted | null): void {
  if (isSending.value) return;
  actions.reply(quote);
  saving.end();
  problem.value = "";
  field.value?.focus();
}
function addImages(files: readonly Given[]): void {
  if (images.add(files)) field.value?.focus();
}
defineExpose({ addImages, preview, reply, focus: () => field.value?.focus() });

// A lost answer is said below the field, with the button, and not twice.
function stopped(): void {
  const isLost = problem.value === lostText;
  saving.end(isLost ? "lost" : "none");
  if (isLost) problem.value = "";
}

async function send(): Promise<void> {
  if (!canSend.value) return;
  noteSending();
  notSent.value = "";
  problem.value = "";
  const attempt = saving.begin();
  const { text } = draft.value;
  // Enter can come before the page knows who answers this text.
  if (calls.value?.text !== text) {
    clearTimeout(timer);
    await askWhoAnswers();
    if (!saving.isNewest(attempt)) return;
  }
  if (draft.value.text !== text) {
    saving.end();
    if (draft.value.text) notSent.value = "Not sent, because the text changed after you sent it. Send it again.";
    return;
  }
  const expected = calls.value;
  if (!isConnected || !hasMessage.value || !images.canSend.value || expected?.text !== text) return stopped();
  images.name();
  const message = draft.value;
  const sent = await place.send({ id: message.id, text: message.text, bots: expected.answer.bots, quoted: message.quote?.message ?? null, ...(message.images.length && { images: message.images.map((image) => image.id) }) });
  if (sent.kind === "done") {
    // The answer of a message that was changed or that was already saved changes nothing in the field.
    if (draft.value.id !== message.id) {
      if (saving.isNewest(attempt) && isSending.value) saving.end();
      return emit("sent");
    }
    saving.end();
    actions.saved(message);
    images.forget(message.images.map((image) => image.id));
    emit("sent");
    return askWhoAnswers();
  }
  if (!saving.isNewest(attempt) || (draft.value.id !== message.id && !isSending.value)) return;
  problem.value = sent.message;
  stopped();
  if (sent.calls) calls.value = { text: message.text, answer: sent.calls };
}

watch(() => members, askWhoAnswers, { immediate: true });
window.addEventListener("storage", kept.followOtherTab);
onUnmounted(() => {
  clearTimeout(timer);
  window.removeEventListener("storage", kept.followOtherTab);
});
</script>

<template>
  <form class="roomComposer" @submit.prevent="send">
    <QuoteLine v-if="draft.quote" :quote="draft.quote" @remove="reply(null)" />
    <p v-if="!isKept" class="details" role="status">{{ notKeptText }}</p>
    <p v-if="problem || notSent" class="problem" role="alert">{{ problem || notSent }}</p>
    <p v-if="images.problem.value" role="alert" class="problem">{{ images.problem.value }}</p>
    <p v-if="images.note.value" role="status" class="details">{{ images.note.value }}</p>
    <WriteField ref="field" :value="draft.text" :project="project" :ask="ask" :name="`Message to the ${place.kind}`" :placeholder="isConnected ? `Message the ${place.kind}` : 'Nothing is sent until the connection is back'" :can-send="canSend" :longest="20000" :images="images" @write="write" @send="send" />
    <SavingLine :step="step" :can-try="canSend" @again="send" @to-field="field?.focus()" />
  </form>
</template>
