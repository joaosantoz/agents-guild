<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { RoomCallsAnswer } from "../../contract/rooms.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import type { Quoted } from "../quote.ts";
import QuoteLine from "../QuoteLine.vue";
import type { SuggestedProject } from "../suggestions/model.ts";
import SuggestingField from "../suggestions/SuggestingField.vue";
import { createRoomDraft, type Draft } from "./draft.ts";
import type { RoomRequests } from "./requests.ts";
import { callsText, type NameOf } from "./text.ts";

const { team, room, project, ask, members, nameOf, isOff, requests } = defineProps<{ readonly team: string; readonly room: number; readonly project: SuggestedProject; readonly ask: Ask; readonly members: string; readonly nameOf: NameOf; readonly isOff: (bot: number) => boolean; readonly requests: RoomRequests }>();
const emit = defineEmits<{ sent: [] }>();

const millisecondsAfterAKey = 150;

const isKept = ref(true);
const kept = keptDraft({ team, kind: "room", id: room }, () => localStorage, Date.now, (next) => (isKept.value = next));
const actions = createRoomDraft(kept, () => crypto.randomUUID(), (next) => (draft.value = next));
const draft = shallowRef<Draft>(actions.first);
const calls = shallowRef<{ readonly text: string; readonly answer: RoomCallsAnswer } | null>(null);
const problem = ref("");
const isSending = ref(false);
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const preview = computed(() => calls.value?.text === draft.value.text && callsText(calls.value.answer, nameOf, isOff));
const canSend = computed(() => !isSending.value && draft.value.text.trim() !== "");

async function askWhoAnswers(): Promise<void> {
  asked += 1;
  const current = asked;
  const { text } = draft.value;
  if (!text.trim()) {
    calls.value = null;
    return;
  }
  const sent = await requests.calls(room, text);
  if (current !== asked) return;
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
defineExpose({ reply });

async function send(): Promise<void> {
  if (!canSend.value) return;
  const expected = calls.value;
  if (expected?.text !== draft.value.text) return askWhoAnswers();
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
    <SuggestingField ref="field" :value="draft.text" :project="project" :ask="ask" aria-label="Message to the room" rows="3" maxlength="20000" @input="write(($event.target as HTMLTextAreaElement).value)" @keydown.meta.enter="send" @keydown.ctrl.enter="send" />
    <p v-if="!isKept" class="details" role="status">{{ notKeptText }}</p>
    <div class="sendLine">
      <p class="details" role="status">{{ preview || "" }}</p>
      <button type="submit" :disabled="!canSend">Send</button>
    </div>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  </form>
</template>
