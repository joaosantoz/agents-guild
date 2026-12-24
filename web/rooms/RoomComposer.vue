<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import type { RoomCallsAnswer } from "../../contract/rooms.ts";
import { saved, storedDraft, written } from "./draft.ts";
import type { RoomRequests } from "./requests.ts";
import { callsText, type NameOf } from "./text.ts";

const { room, members, nameOf, isOff, requests } = defineProps<{ readonly room: number; readonly members: string; readonly nameOf: NameOf; readonly isOff: (bot: number) => boolean; readonly requests: RoomRequests }>();
const emit = defineEmits<{ sent: [] }>();

const millisecondsAfterAKey = 150;
const newId = () => crypto.randomUUID();

const draft = shallowRef(storedDraft(room, localStorage, newId));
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
  draft.value = written(room, draft.value, text, localStorage, newId);
  problem.value = "";
  clearTimeout(timer);
  timer = setTimeout(askWhoAnswers, millisecondsAfterAKey);
}

async function send(): Promise<void> {
  if (!canSend.value) return;
  const expected = calls.value;
  if (expected?.text !== draft.value.text) return askWhoAnswers();
  isSending.value = true;
  problem.value = "";
  const message = draft.value;
  const sent = await requests.send(room, { id: message.id, text: message.text, bots: expected.answer.bots });
  isSending.value = false;
  if (sent.kind === "done") {
    draft.value = saved(room, draft.value, message, localStorage, newId);
    emit("sent");
    return askWhoAnswers();
  }
  problem.value = sent.message;
  if (sent.calls) calls.value = { text: message.text, answer: sent.calls };
}

watch(() => members, askWhoAnswers, { immediate: true });
onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <form class="roomComposer" @submit.prevent="send">
    <textarea :value="draft.text" aria-label="Message to the room" rows="3" maxlength="20000" @input="write(($event.target as HTMLTextAreaElement).value)" @keydown.meta.enter="send" @keydown.ctrl.enter="send"></textarea>
    <p v-if="preview" class="details" role="status">{{ preview }}</p>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <button type="submit" :disabled="!canSend">Send</button>
  </form>
</template>
