<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { RoomCallsAnswer } from "../../contract/rooms.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import type { Quoted } from "../quote.ts";
import QuoteLine from "../QuoteLine.vue";
import type { SuggestedProject } from "../suggestions/model.ts";
import WriteField from "../suggestions/WriteField.vue";
import { createRoomDraft, type Draft } from "./draft.ts";
import type { RoomRequests } from "./requests.ts";
import { callsText, type NameOf } from "./text.ts";

const { team, room, isConnected, project, ask, members, nameOf, isOff, requests } = defineProps<{ readonly team: string; readonly isConnected: boolean; readonly room: number; readonly project: SuggestedProject; readonly ask: Ask; readonly members: string; readonly nameOf: NameOf; readonly isOff: (bot: number) => boolean; readonly requests: RoomRequests }>();
const emit = defineEmits<{ sent: [] }>();

const millisecondsAfterAKey = 150;

const isKept = ref(true);
const kept = keptDraft({ team, kind: "room", id: room }, () => localStorage, Date.now, (next) => (isKept.value = next));
const actions = createRoomDraft(kept, () => crypto.randomUUID(), (next) => (draft.value = next));
const draft = shallowRef<Draft>(actions.first);
const calls = shallowRef<{ readonly text: string; readonly answer: RoomCallsAnswer } | null>(null);
const problem = ref("");
const isSending = ref(false);
const notSent = ref("");
let asked = 0;
let newestAsk = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

const preview = computed(() => calls.value?.text === draft.value.text && callsText(calls.value.answer, nameOf, isOff));
const canSend = computed(() => isConnected && !isSending.value && draft.value.text.trim() !== "");

// Who waits for an answer finds the one of the newest question.
function askWhoAnswers(): Promise<void> {
  newestAsk = askForCalls();
  return newestAsk;
}

async function askForCalls(): Promise<void> {
  asked += 1;
  const current = asked;
  const { text } = draft.value;
  if (!text.trim()) {
    calls.value = null;
    return;
  }
  const sent = await requests.calls(room, text);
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
defineExpose({ reply, focus: () => field.value?.focus() });

async function send(): Promise<void> {
  if (!canSend.value) return;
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
  const message = draft.value;
  const sent = await requests.send(room, { id: message.id, text: message.text, bots: expected.answer.bots, quoted: message.quote?.message ?? null });
  isSending.value = false;
  if (sent.kind === "done") {
    actions.saved(message);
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
    <p class="details calls" role="status">{{ preview || "" }}</p>
    <p v-if="!isKept" class="details" role="status">{{ notKeptText }}</p>
    <p v-if="problem || notSent" class="problem" role="alert">{{ problem || notSent }}</p>
    <WriteField ref="field" :value="draft.text" :project="project" :ask="ask" name="Message to the room" :placeholder="isConnected ? 'Message the room' : 'Nothing is sent until the connection is back'" :can-send="canSend" :longest="20000" @write="write" @send="send" />
  </form>
</template>
