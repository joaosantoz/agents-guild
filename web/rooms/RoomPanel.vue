<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { RoomCallView, RoomMessageView, RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import { useCardLabels } from "../board/useCardLabels.ts";
import type { Ask } from "../connection.ts";
import type { OpenedRoom } from "../conversation/open.ts";
import { followEnd } from "../following.ts";
import { hold, holdPlace } from "../holding.ts";
import { lastChoice } from "../last-choice.ts";
import { quotedOf } from "../quote.ts";
import type { BotRow } from "../list/bot-row.ts";
import type { SuggestedProject } from "../suggestions/model.ts";
import { createRoomModel, type Finding } from "./model.ts";
import type { RoomRequests, Sent } from "./requests.ts";
import { leftWorkOf } from "./left-work.ts";
import RoomComposer from "./RoomComposer.vue";
import { moveAfter } from "./scroll.ts";
import { roomLines } from "./lines.ts";
import RoomMessages from "./RoomMessages.vue";
import RoomQueue from "./RoomQueue.vue";
import { alreadyCalledText, authorName, notFoundText, roomNotice } from "./text.ts";

const { team, room, chosen, isConnected, bots, rows, noon, areAgentsLive, requests, prefixes, mark: boardMark, project, ask } = defineProps<{ readonly team: string; readonly chosen: OpenedRoom; readonly isConnected: boolean; readonly room: RoomView; readonly bots: readonly BotView[]; readonly rows: ReadonlyMap<number, BotRow>; readonly noon: number; readonly areAgentsLive: boolean; readonly requests: RoomRequests; readonly prefixes: readonly string[]; readonly mark: string | null; readonly project: SuggestedProject; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [message: number]; openConversation: [bot: number] }>();

const nearTheStart = 200;
const nearTheEnd = 200;

const model = createRoomModel(requests.messages, shallowRef);
const history = computed(() => model.history.value);
const messages = computed(() => history.value?.messages ?? []);
const shownLines = computed(() => roomLines(messages.value, noon));
const labels = useCardLabels(ask, () => messages.value.map(({ text }) => text), () => prefixes, () => boardMark);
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

const reply = (message: RoomMessageView) => composer.value?.reply(quotedOf({ message: message.id, from: authorName(message), text: message.text }));

async function call(message: RoomMessageView, { bot, name: called, delivery }: RoomCallView): Promise<void> {
  const result = await done(delivery === null ? requests.callOverLimit(message.id, bot) : requests.callAgain(delivery));
  if (result?.kind === "alreadyCalled") alreadyCalled.value = { bot, name: called };
  await model.refresh([...room.openCalls, { message: message.id }]);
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
    const moved = element && hold(element);
    await nextTick();
    if (move === "end") toEnd();
    else if (move === "keepLine" && element) element.scrollTop = element.scrollHeight - fromTheEnd;
    else if (move === "offer") hasNewBelow.value = true;
    // The calls of a message can take another line, or leave one.
    else if (isAtEnd() && !next?.hasNewer && !previous?.hasNewer) toEnd();
    else if (element && moved) element.scrollTop += moved();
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

async function goTo(opened: OpenedRoom, target: number): Promise<void> {
  finding.value = null;
  found.value = null;
  const next = await model.find(room.id, target);
  if (chosen !== opened) return;
  finding.value = next;
  found.value = next === "shown" ? target : null;
  await nextTick();
  await nextTick();
  const entry = area.value?.querySelector(".entry.found");
  entry?.scrollIntoView({ block: "center" });
  if (entry) placed();
}

watch(
  () => chosen,
  async (opened) => {
    if (opened.message !== null) void goTo(opened, opened.message);
    await nextTick();
    if (opened.isToWrite && lastChoice.canTakeFocus()) composer.value?.focus();
  },
  { immediate: true },
);
</script>

<template>
  <section class="roomPanel conversation" :class="{ isLost: !isConnected }" :style="{ '--bot': 'var(--on)' }" :aria-label="`Room ${room.name}`">
    <div ref="area" class="entries" tabindex="0" :aria-label="`Messages of ${room.name}`" @scroll.passive="scrolled">
      <div class="talk">
        <button v-if="history?.hasOlder" type="button" class="link atStart" @click="model.readOlder()">Show what came before</button>
        <div v-if="!history?.isLoaded" class="bones"><p class="hidden" role="status">Reading the room…</p><span /><span /><span /></div>
        <p v-else-if="!messages.length" class="empty inRoom">No messages in this room.</p>
        <RoomMessages :lines="shownLines" :found="found" :left-work="leftWork" :prefixes="prefixes" :labels="labels" @open-card="(label) => emit('openCard', label)" @open-message="(message) => emit('openMessage', message)" @open-conversation="(bot) => emit('openConversation', bot)" @reply="reply" @call="call" />
      </div>
    </div>
    <div class="foot">
      <button v-if="history?.hasNewer" type="button" class="newBelow" @click="model.showNewest()">Show the newest messages</button>
      <button v-else-if="hasNewBelow" type="button" class="newBelow" @click="toEnd">New text below</button>
      <p v-if="problem || history?.problem" class="problem" role="alert">{{ problem || history?.problem }}</p>
      <p v-if="answer" class="details" role="status">{{ answer }}</p>
      <p v-if="notFound" class="notice" role="status">{{ notFound }}</p>
      <RoomQueue :turns="room.turns" :name-of="nameOf" :rows="rows" :notice="notice" :calls="composer?.preview || ''" @to-field="composer?.focus()" />
      <RoomComposer ref="composer" :is-connected="isConnected" :team="team" :room="room.id" :project="project" :ask="ask" :members="members" :name-of="nameOf" :is-off="isOff" :requests="requests" @sent="history?.hasNewer ? model.showNewest() : model.refresh(room.openCalls)" />
    </div>
  </section>
</template>
