<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { RoomCallView, RoomMessageView, RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import MentionText from "../board/MentionText.vue";
import { useCardLabels } from "../board/useCardLabels.ts";
import type { Ask } from "../connection.ts";
import { followEnd } from "../following.ts";
import { holdPlace } from "../holding.ts";
import { isWriting } from "../last-choice.ts";
import { quotedOf } from "../quote.ts";
import QuotedMessage from "../QuotedMessage.vue";
import type { SuggestedProject } from "../suggestions/model.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import { createRoomModel, type Finding } from "./model.ts";
import type { RoomRequests, Sent } from "./requests.ts";
import { leftWorkOf } from "./left-work.ts";
import LeftWorkLine from "./LeftWorkLine.vue";
import RoomComposer from "./RoomComposer.vue";
import { moveAfter } from "./scroll.ts";
import { alreadyCalledText, authorName, callLine, detailsOf, notFoundText, removeText, roomNotice, turnLine } from "./text.ts";

const { team, room, bots, areAgentsLive, requests, wanted, prefixes, mark: boardMark, project, ask } = defineProps<{ readonly team: string; readonly room: RoomView; readonly wanted: { readonly message: number } | null; readonly bots: readonly BotView[]; readonly areAgentsLive: boolean; readonly requests: RoomRequests; readonly prefixes: readonly string[]; readonly mark: string | null; readonly project: SuggestedProject; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [message: number]; openConversation: [bot: number] }>();

const nearTheStart = 200;
const nearTheEnd = 200;

const model = createRoomModel(requests.messages, shallowRef);
const history = computed(() => model.history.value);
const messages = computed(() => history.value?.messages ?? []);
const labels = useCardLabels(ask, () => messages.value.map(({ text }) => text), () => prefixes, () => boardMark);
const projectBots = computed(() => bots.filter((bot) => bot.project === room.project));
const nameOf = (bot: number) => bots.find(({ id }) => id === bot)?.name ?? "A removed bot";
const isOff = (bot: number) => bots.find(({ id }) => id === bot)?.state.kind === "off";
const leftWork = computed(() => new Map(messages.value.flatMap((message) => {
  const left = leftWorkOf(message, bots, areAgentsLive);
  return left ? [[message.id, left] as const] : [];
})));
const members = computed(() => room.members.map((bot) => `${bot} ${nameOf(bot)} ${isOff(bot)}`).join());
const mark = computed(() => JSON.stringify([room.id, room.lastMessage, room.lastCall, room.openCalls]));
const notice = computed(() => roomNotice(room.members, isOff));

const alreadyCalled = shallowRef<{ readonly bot: number; readonly name: string } | null>(null);
const answer = computed(() => alreadyCalled.value && alreadyCalledText(messages.value, alreadyCalled.value.bot, alreadyCalled.value.name));
const problem = ref("");
const name = ref<string | null>(null);
const isRemoving = ref(false);
const composer = useTemplateRef("composer");
const found = ref<number | null>(null);
const finding = ref<Finding | null>(null);
const notFound = computed(() => notFoundText(finding.value));
const area = useTemplateRef("area");
const { hasNewBelow, isAtEnd, toEnd, measure, placed } = followEnd(area);

async function scrolled(): Promise<void> {
  measure();
  const element = area.value;
  if (!element?.clientHeight) return;
  if (element.scrollHeight - element.scrollTop - element.clientHeight < nearTheEnd) await model.readNewer();
  if (element.scrollTop < nearTheStart) await model.readOlder();
}

async function done<Answer>(request: Promise<Sent<Answer>>): Promise<Answer | null> {
  problem.value = "";
  alreadyCalled.value = null;
  const sent = await request;
  if (sent.kind === "done") return sent.answer;
  problem.value = sent.message;
  return null;
}

async function call(message: RoomMessageView, { bot, name: called, delivery }: RoomCallView): Promise<void> {
  const result = await done(delivery === null ? requests.callOverLimit(message.id, bot) : requests.callAgain(delivery));
  if (result?.kind === "alreadyCalled") alreadyCalled.value = { bot, name: called };
  await model.refresh([...room.openCalls, { message: message.id }]);
}

async function rename(): Promise<void> {
  if (name.value === null) return;
  if ((await done(requests.rename(room.id, name.value))) === null && problem.value) return;
  name.value = null;
}

async function remove(): Promise<void> {
  isRemoving.value = false;
  await done(requests.remove(room.id));
}

async function toggle(bot: number, box: HTMLInputElement): Promise<void> {
  const isMember = box.checked;
  await done(isMember ? requests.addMember(room.id, bot) : requests.removeMember(room.id, bot));
  if (problem.value) box.checked = !isMember;
}

watch(
  mark,
  async () => {
    void model.show(room.id);
    await model.refresh(room.openCalls);
  },
  { immediate: true },
);

watch(
  () => model.history.value,
  async (next, previous) => {
    const move = moveAfter(previous, next, isAtEnd());
    const element = area.value;
    const fromTheEnd = element ? element.scrollHeight - element.scrollTop : 0;
    await nextTick();
    if (move === "end") toEnd();
    else if (move === "keepLine" && element) element.scrollTop = element.scrollHeight - fromTheEnd;
    else if (move === "offer") hasNewBelow.value = true;
  },
);

// A label is longer than its key, so the entries grow when the labels arrive.
watch(labels, async () => {
  if (area.value) await holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
});

// The line of a work changes its height when the work leaves the list of the bot.
const lines = computed(() => [...leftWork.value].map(([id, { running }]) => `${id} ${running.length > 0}`).join());
watch([lines, messages], async ([, next], [, previous]) => {
  if (area.value && next === previous) await holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
});

async function goTo(target: { readonly message: number }): Promise<void> {
  finding.value = null;
  found.value = null;
  const next = await model.find(room.id, target.message);
  if (wanted !== target) return;
  finding.value = next;
  found.value = next === "shown" ? target.message : null;
  await nextTick();
  await nextTick();
  const entry = area.value?.querySelector(".entry.found");
  entry?.scrollIntoView({ block: "center" });
  if (entry) placed();
  if (!isWriting(document.activeElement)) area.value?.focus({ preventScroll: true });
}

watch(
  () => wanted,
  (target) => {
    if (target) void goTo(target);
  },
  { immediate: true },
);
</script>

<template>
  <div class="roomPanel">
    <header>
      <form v-if="name !== null" class="tools" @submit.prevent="rename">
        <input v-model="name" aria-label="Name of the room" required maxlength="50" />
        <button type="submit">Save</button>
        <button type="button" @click="name = null">Cancel</button>
      </form>
      <h3 v-else>{{ room.name }}</h3>
      <div class="tools">
        <button type="button" @click="name = room.name">Rename</button>
        <button type="button" @click="isRemoving = true">Remove…</button>
      </div>
    </header>
    <details>
      <summary>{{ room.members.length === 1 ? "1 bot" : `${room.members.length} bots` }}</summary>
      <label v-for="bot in projectBots" :key="bot.id" class="member">
        <input type="checkbox" :checked="room.members.includes(bot.id)" @change="toggle(bot.id, $event.target as HTMLInputElement)" />
        {{ bot.name }}{{ isOff(bot.id) ? " (off)" : "" }}
      </label>
    </details>
    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="problem || history?.problem" class="problem" role="alert">{{ problem || history?.problem }}</p>
    <p v-if="answer" class="details" role="status">{{ answer }}</p>
    <p v-if="notFound" class="notice" role="status">{{ notFound }}</p>
    <div ref="area" class="entries" tabindex="0" :aria-label="`Messages of ${room.name}`" @scroll.passive="scrolled">
      <button v-if="history?.hasOlder" type="button" class="link" @click="model.readOlder()">Show what came before</button>
      <p v-if="!history?.isLoaded" class="empty">Reading the room…</p>
      <p v-else-if="!messages.length" class="empty">No messages in this room.</p>
      <article v-for="message in messages" :key="message.id" :class="['entry', { reply: message.author.kind === 'bot', found: message.id === found }]">
        <p class="details">{{ detailsOf(message, new Date(message.atMilliseconds).toLocaleString()) }}</p>
        <QuotedMessage v-if="message.quote" :quote="message.quote" @open="(quote) => emit('openMessage', quote.message)" />
        <p class="text"><MentionText :text="message.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
        <LeftWorkLine v-if="leftWork.has(message.id)" :left="leftWork.get(message.id)!" @open="(bot) => emit('openConversation', bot)" />
        <button type="button" class="link" :aria-label="`Reply to ${authorName(message)}`" @click="composer?.reply(quotedOf({ message: message.id, from: authorName(message), text: message.text }))">Reply</button>
        <p v-for="called in message.calls" :key="`${called.bot} ${called.delivery}`" class="details">
          {{ callLine(called).text }}
          <button v-if="callLine(called).action" type="button" class="link" @click="call(message, called)">{{ callLine(called).action === "call" ? `Call ${called.name}` : "Call again" }}</button>
        </p>
      </article>
    </div>
    <button v-if="history?.hasNewer" type="button" @click="model.showNewest()">Show the newest messages</button>
    <button v-else-if="hasNewBelow" type="button" @click="toEnd">New text below</button>
    <p v-for="turn in room.turns" :key="`${turn.bot} ${turn.message}`" class="details">{{ turnLine(turn, nameOf) }}</p>
    <RoomComposer ref="composer" :team="team" :room="room.id" :project="project" :ask="ask" :members="members" :name-of="nameOf" :is-off="isOff" :requests="requests" @sent="history?.hasNewer ? model.showNewest() : model.refresh(room.openCalls)" />
    <ConfirmDialog v-if="isRemoving" :title="`Remove ${room.name}?`" :warning="removeText(room)" text="The bots of the room stay in the team." action="Remove" back="Keep it" :refusal="null" :is-sending="false" @confirm="remove" @close="isRemoving = false" />
  </div>
</template>
