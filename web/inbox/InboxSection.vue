<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watchEffect } from "vue";
import type { InboxView } from "../../contract/inbox.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { TeamState } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import InboxLine from "./InboxLine.vue";
import { inboxNotices, pageTitle, shownLines, type Action, type Place } from "./lines.ts";

const { inbox, team, rooms, now, ask } = defineProps<{ readonly inbox: InboxView | null; readonly team: NonNullable<TeamState>; readonly rooms: readonly RoomView[]; readonly now: number; readonly ask: Ask; readonly canOpen: (place: Place) => boolean }>();
const emit = defineEmits<{ open: [place: Place] }>();

const sending = ref(false);
const question = shallowRef<{ readonly line: string; readonly action: Action } | null>(null);
const refused = shallowRef<{ readonly line: string; readonly message: string } | null>(null);

const noon = computed(() => new Date(now).setHours(12, 0, 0, 0));
const known = computed(() => (inbox && team.kind === "ready" ? { inbox, about: { team, rooms, now: noon.value } } : null));
const lines = computed(() => (known.value ? shownLines(known.value.inbox, known.value.about) : []));
const notices = computed(() => (known.value ? inboxNotices(known.value.inbox, known.value.about) : []));

async function send(line: string, action: Action): Promise<void> {
  if (sending.value) return;
  sending.value = true;
  refused.value = null;
  const sent = await action.send(ask);
  sending.value = false;
  if (sent.kind === "done") question.value = null;
  if (sent.kind === "refused") refused.value = { line, message: sent.refusal.message };
}

function start(line: string, action: Action): void {
  refused.value = null;
  if (action.question) question.value = { line, action };
  if (!action.question) void send(line, action);
}

watchEffect(() => (document.title = pageTitle(lines.value.length)));
onUnmounted(() => (document.title = pageTitle(0)));
</script>

<template>
  <section aria-labelledby="inbox-title">
    <h2 id="inbox-title">Inbox <span v-if="lines.length" class="count">{{ lines.length }}</span></h2>
    <p v-if="!known" class="problem" role="alert">The app can't read the Inbox now.</p>
    <p v-for="notice in notices" :key="notice" class="notice">{{ notice }}</p>
    <ul v-if="lines.length" class="list">
      <InboxLine v-for="line in lines" :key="line.key" :line="line" :refusal="refused?.line === line.key && !question ? refused.message : null" :is-sending="sending" :can-open="line.place !== null && canOpen(line.place)" @act="(action) => start(line.key, action)" @open="(place) => emit('open', place)" />
    </ul>
    <p v-else-if="known" class="empty">Nothing waits for you.</p>
    <p v-if="known" class="empty">A question in the answer to something you typed in a terminal isn't listed here.</p>
    <ConfirmDialog
      v-if="question?.action.question"
      :key="question.action.label"
      :title="question.action.question.title"
      :warning="question.action.question.warning"
      :text="question.action.question.text"
      :action="question.action.question.action"
      back="Keep it"
      :refusal="refused?.message ?? null"
      :is-sending="sending"
      @confirm="send(question.line, question.action)"
      @close="question = null"
    />
  </section>
</template>
