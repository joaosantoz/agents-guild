<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { InboxLineView } from "../../contract/inbox.ts";
import type { RoomCallView, RoomMessageView, RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import { useCardLabels } from "../board/useCardLabels.ts";
import type { Ask } from "../connection.ts";
import { showConversationOf } from "../conversation/chosen.ts";
import type { OpenedRoom } from "../conversation/open.ts";
import { provideArea } from "../files/area.ts";
import EndButton from "../EndButton.vue";
import { followEnd } from "../following.ts";
import { isTouch } from "../suggestions/enter.ts";
import { hold, holdPlace } from "../holding.ts";
import { lineOf } from "../images/shown.ts";
import { useDrop } from "../images/useDrop.ts";
import { lastChoice } from "../last-choice.ts";
import { useArrivals } from "../motion/useArrivals.ts";
import { quotedOf } from "../quote.ts";
import type { BotRow } from "../list/bot-row.ts";
import { keepSame } from "../same.ts";
import type { SuggestedProject } from "../suggestions/model.ts";
import { createRoomModel, type Finding } from "./model.ts";
import { busyIn, placeOfRoom, placeOfThread } from "./place.ts";
import type { RoomRequests, Sent } from "./requests.ts";
import { type LeftWork, leftWorkOf } from "./left-work.ts";
import RoomComposer from "./RoomComposer.vue";
import { moveAfter } from "./scroll.ts";
import { roomLines } from "./lines.ts";
import RoomMessages from "./RoomMessages.vue";
import RoomQueue from "./RoomQueue.vue";
import { isThreadNew, seeThread } from "./seen.ts";
import ThreadFirst from "./ThreadFirst.vue";
import { type ThreadLink, threadLinks } from "./threads.ts";
import { alreadyCalledText, authorName, notFoundText, roomNotice } from "./text.ts";
import { unlessRefused } from "../refused.ts";

const { team, room, chosen, isConnected, bots, rows, limits, noon, areAgentsLive, requests, prefixes, mark: boardMark, project, ask, isVisible, inbox } = defineProps<{ readonly team: string; readonly chosen: OpenedRoom; readonly isConnected: boolean; readonly room: RoomView; readonly bots: readonly BotView[]; readonly rows: ReadonlyMap<number, BotRow>; readonly limits: ReadonlyMap<number, string>; readonly noon: number; readonly areAgentsLive: boolean; readonly requests: RoomRequests; readonly prefixes: readonly string[]; readonly mark: string | null; readonly project: SuggestedProject; readonly ask: Ask; readonly isVisible: boolean; readonly inbox: readonly InboxLineView[] }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [message: number]; openConversation: [bot: number]; openThread: [first: number]; gone: [first: number] }>();

const nearTheStart = 200;
const nearTheEnd = 200;

// A panel is of one room or of one thread for as long as it lives.
const thread = chosen.thread ?? null;
const first = shallowRef<RoomMessageView | null>(null);
const isActive = ref(true);
const activations = ref(0);
onActivated(() => {
  isActive.value = true;
  activations.value += 1;
});
onDeactivated(() => (isActive.value = false));
const place = thread === null ? placeOfRoom(room.id, requests) : placeOfThread(thread, requests, { onFirst: (next) => (first.value = next), onGone: () => isActive.value && emit("gone", thread) });
const busy = computed(() => busyIn(room, thread));

const model = createRoomModel(place.messages, shallowRef);
const history = computed(() => model.history.value);
const messages = computed(() => history.value?.messages ?? []);
const everything = computed(() => (first.value ? [first.value, ...messages.value] : messages.value));
const lines = computed(() => roomLines(everything.value, noon, limits));
const firstLines = computed(() => (first.value ? lines.value.slice(0, 1) : []));
// The line below the first message separates it, so the first answer always has its name.
const shownLines = computed(() => (first.value ? lines.value.slice(1).map((line, index) => (index ? line : { ...line, isSameWriter: false })) : lines.value));
const labels = useCardLabels(ask, () => everything.value.map(({ text }) => text), () => prefixes, () => boardMark);
const nameOf = (bot: number) => bots.find(({ id }) => id === bot)?.name ?? "A removed bot";
const isOff = (bot: number) => bots.find(({ id }) => id === bot)?.state.kind === "off";
// The state of the app comes whole, and each new value here draws every message again. These stay the same while they say the same.
const leftWork = computed((before?: ReadonlyMap<number, LeftWork>): ReadonlyMap<number, LeftWork> => keepSame(before, new Map(everything.value.flatMap((message) => {
  const left = leftWorkOf(message, bots, areAgentsLive);
  return left ? [[message.id, left] as const] : [];
}))));
const shownPrefixes = computed((before?: readonly string[]) => keepSame(before, prefixes));
const members = computed(() => room.members.map((bot) => `${bot} ${nameOf(bot)} ${isOff(bot)}`).join());
const mark = computed(() => JSON.stringify([room.id, room.lastMessage, room.lastCall, room.openCalls, room.lastThreadMessage, thread === null ? null : busy.value.openCalls]));
// Each thread keeps what was seen in the browser, which says nothing when it changes.
const threads = computed((before?: ReadonlyMap<number, ThreadLink> | null) => (thread === null && activations.value >= 0 ? keepSame(before, threadLinks(messages.value, { room, lines: inbox, nameOf, now: noon, isNew: (one) => isThreadNew(one, localStorage) })) : null));
const notice = computed(() => roomNotice(room.members, isOff));

const alreadyCalled = shallowRef<{ readonly bot: number; readonly name: string } | null>(null);
const answer = computed(() => alreadyCalled.value && alreadyCalledText(messages.value, alreadyCalled.value.bot, alreadyCalled.value.name));
const problem = ref("");
const composer = useTemplateRef("composer");
const { isOver, on: drops } = useDrop((files) => composer.value?.addImages(files));
const found = ref<number | null>(null);
const finding = ref<Finding | null>(null);
const notFound = computed(() => notFoundText(finding.value));
const page = window;
const area = useTemplateRef("area");
const linkOf = (message: number) => area.value?.querySelector<HTMLElement>(`[data-thread="${message}"]`);
const { hasNewBelow, isFar, isAtEnd, toEnd, measure, placed } = followEnd(area);
provideArea(area, { isAtEnd, toEnd, measure });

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

const reply = (message: RoomMessageView) => composer.value?.reply(quotedOf({ message: message.id, from: authorName(message), text: lineOf({ images: message.images?.length ?? 0, files: message.files?.length ?? 0 }, message.text, message.files?.[0]?.name) }));

async function call(message: RoomMessageView, { bot, name: called, delivery }: RoomCallView): Promise<void> {
  const result = await done(delivery === null ? requests.callOverLimit(message.id, bot) : requests.callAgain(delivery));
  if (result?.kind === "alreadyCalled") alreadyCalled.value = { bot, name: called };
  await model.refresh([...busy.value.openCalls, { message: message.id }]);
}

let { lastThreadMessage } = room;
watch(
  mark,
  async () => {
    const hasThreadsChanged = thread === null && room.lastThreadMessage !== lastThreadMessage;
    lastThreadMessage = room.lastThreadMessage;
    void model.show(place.id);
    await model.refresh(busy.value.openCalls, hasThreadsChanged);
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

const holdNow = () => area.value && void holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
function shownWhole(): void {
  area.value?.focus({ preventScroll: true });
  measure();
}

// The state of a thread can take another line, and the first reply changes the link that has the focus.
watch(threads, async () => {
  if (area.value) await holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
  if (chosen.from && isActive.value && document.activeElement === document.body && lastChoice.canTakeFocus()) linkOf(chosen.from)?.focus({ preventScroll: true });
});

watch(() => [isActive.value && isVisible, history.value] as const, ([isSeen, shown]) => {
  const last = shown?.messages.at(-1);
  if (thread !== null && isSeen && shown?.isLoaded && !shown.hasNewer && last) seeThread({ first: thread, lastMessage: last.id }, localStorage);
}, { immediate: true });

// The line of a work changes its height when the work leaves the list of the bot.
const works = computed(() => [...leftWork.value].map(([id, { running }]) => `${id} ${running.length > 0}`).join());
watch([works, messages], async ([, next], [, previous]) => {
  if (area.value && next === previous) await holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
});

useArrivals({
  area,
  items: () => messages.value.map(({ id, author }) => ({ key: `message-${id}`, by: author.kind })),
  place: () => (history.value?.isLoaded && !history.value.hasNewer ? "newest" : null),
  isConnected: () => isConnected,
  isAtEnd,
  toEnd,
});

async function goTo(opened: OpenedRoom, target: number): Promise<void> {
  finding.value = null;
  found.value = null;
  const next = target === thread ? "shown" : await model.find(place.id, target);
  if (chosen !== opened) return;
  finding.value = next;
  found.value = next === "shown" ? target : null;
  await nextTick();
  await nextTick();
  const entry = area.value?.querySelector(".entry.found");
  entry?.scrollIntoView({ block: "center" });
  if (entry) placed();
}

const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

// The room comes back where it was, and only a thread that was opened from another place needs to be found.
async function comeBack(opened: OpenedRoom, from: number): Promise<void> {
  await twoFrames();
  if (!linkOf(from)) await model.find(place.id, from);
  await nextTick();
  await nextTick();
  const link = linkOf(from);
  if (chosen !== opened || !link || !area.value) return;
  const [{ top, bottom }, view] = [link.getBoundingClientRect(), area.value.getBoundingClientRect()];
  if (top < view.top || bottom > view.bottom) {
    link.closest(".entry")?.scrollIntoView({ block: "center" });
    placed();
  }
  if (lastChoice.canTakeFocus()) link.focus({ preventScroll: true });
}

watch(
  () => chosen,
  async (opened) => {
    if (opened.from) void comeBack(opened, opened.from);
    if (opened.message !== null) void goTo(opened, opened.message);
    await nextTick();
    if (opened.isToWrite && lastChoice.canTakeFocus()) composer.value?.focus();
  },
  { immediate: true },
);
</script>

<template>
  <section class="roomPanel conversation" :class="{ isLost: !isConnected, isDropping: isOver }" v-on="drops" :style="{ '--bot': 'var(--on)' }" :aria-label="thread === null ? `Room ${room.name}` : `Thread in ${room.name}`">
    <div ref="area" class="entries" tabindex="0" :aria-label="thread === null ? `Messages of ${room.name}` : `Messages of a thread in ${room.name}`" @scroll.passive="scrolled">
      <div class="talkCover">
        <div class="talk">
          <ThreadFirst v-if="first" v-slot="{ isCut, showAll }" @cut="holdNow" @whole="shownWhole">
            <RoomMessages :lines="firstLines" :found="found" :left-work="leftWork" :prefixes="shownPrefixes" :labels="labels" :threads="null" @open-card="(label) => emit('openCard', label)" @open-message="(message) => emit('openMessage', message)" @open-conversation="(bot) => emit('openConversation', bot)" @reply="reply" @call="call">
              <button v-if="isCut" type="button" class="link showAll" @click="showAll">Show all</button>
            </RoomMessages>
          </ThreadFirst>
          <button v-if="history?.hasOlder" type="button" class="link atStart" @click="model.readOlder()">Show what came before</button>
          <div v-if="!history?.isLoaded" class="bones"><p class="hidden" role="status">Reading the {{ place.kind }}…</p><span /><span /><span /></div>
          <p v-else-if="!messages.length" class="empty inRoom">{{ thread === null ? "No messages in this room." : "No replies yet." }}</p>
          <RoomMessages :lines="shownLines" :found="found" :left-work="leftWork" :prefixes="shownPrefixes" :labels="labels" :threads="threads" @open-thread="(message) => emit('openThread', message)" @open-card="(label) => emit('openCard', label)" @open-message="(message) => emit('openMessage', message)" @open-conversation="(bot) => emit('openConversation', bot)" @reply="reply" @call="call" />
        </div>
      </div>
    </div>
    <div class="foot">
      <button v-if="history?.hasNewer" type="button" class="newBelow" @click="model.showNewest()">Show the newest messages</button>
      <EndButton v-else :is-far="isFar" :has-new-below="hasNewBelow" @to-end="toEnd" @to-field="(isTouch(page) ? area : composer)?.focus()" />
      <p v-if="problem || unlessRefused(history?.problem)" class="problem" role="alert">{{ problem || unlessRefused(history?.problem) }}</p>
      <p v-if="answer" class="details" role="status">{{ answer }}</p>
      <p v-if="notFound" class="notice" role="status">{{ notFound }}</p>
      <RoomQueue :turns="busy.turns" :name-of="nameOf" :rows="rows" :notice="notice" :calls="composer?.preview || ''" @to-field="composer?.focus()" @answer="(bot) => showConversationOf(bot, { isToWrite: true, isToAnswer: true })" />
      <RoomComposer ref="composer" :is-connected="isConnected" :team="team" :place="place" :project="project" :ask="ask" :members="members" :name-of="nameOf" :is-off="isOff" :bots="bots" :in-room="room.members" @sent="history?.hasNewer ? model.showNewest() : model.refresh(busy.openCalls)" />
    </div>
  </section>
</template>
