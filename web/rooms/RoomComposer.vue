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
const isSending = ref(false);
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
  problem.value = "";
  clearTimeout(timer);
  timer = setTimeout(askWhoAnswers, millisecondsAfterAKey);
}

const field = useTemplateRef("field");
function reply(quote: Quoted | null): void {
  if (isSending.value) return;
  actions.reply(quote);
  problem.value = "";
  field.value?.focus();
}
function addImages(files: readonly Given[]): void {
  if (images.add(files)) field.value?.focus();
}
defineExpose({ addImages, preview, reply, focus: () => field.value?.focus() });

async function send(): Promise<void> {
  if (!canSend.value) return;
  noteSending();
  notSent.value = "";
  const { text } = draft.value;
  // Enter can come before the page knows who answers this text.
  if (calls.value?.text !== text) {
    clearTimeout(timer);
    await askWhoAnswers();
  }
  if (draft.value.text !== text) {
    if (draft.value.text) notSent.value = "Not sent, because the text changed after you sent it. Send it again.";
    return;
  }
  const expected = calls.value;
  if (!canSend.value || expected?.text !== text) return;
  isSending.value = true;
  problem.value = "";
  images.name();
  const message = draft.value;
  const sent = await place.send({ id: message.id, text: message.text, bots: expected.answer.bots, quoted: message.quote?.message ?? null, ...(message.images.length && { images: message.images.map((image) => image.id) }) });
  isSending.value = false;
  if (sent.kind === "done") {
    actions.saved(message);
    images.forget(message.images.map((image) => image.id));
    emit("sent");
    return askWhoAnswers();
  }
  problem.value = sent.message;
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
  </form>
</template>
