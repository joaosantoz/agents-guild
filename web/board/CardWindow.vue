<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import { lastChoice } from "../last-choice.ts";
import { closeAtOnce } from "../team/close-at-once.ts";
import CardDetails from "./CardDetails.vue";
import CardNote from "./CardNote.vue";
import { type CardPlaceOnWay, nameOfCard, wayTo } from "./card-way.ts";
import { byName } from "./epics.ts";
import { type BoardModel, createBoardModel, hasWritten } from "./model.ts";
import { focusWork, linkAt, placeOfLink } from "./open-dialog.ts";
import { boardRequests } from "./requests.ts";
import { changeAnchor } from "./text.ts";
import type { WantedCard } from "./wanted-card.ts";

// The only open card of the page. Its reading of the board is its own, so the page behind stays as it is.
const { team, mark, wanted, isConnected, ask, boardBehind } = defineProps<{ readonly team: TeamView; readonly mark: string | null; readonly wanted: WantedCard; readonly isConnected: boolean; readonly ask: Ask; readonly boardBehind: number | null }>();
const emit = defineEmits<{ showInBoard: [card: CardPlaceOnWay] }>();

type Step = CardPlaceOnWay & { readonly scroll: number; readonly link: ReturnType<typeof placeOfLink> };
type Going = WantedCard & { readonly back: Step | null };

const quietMilliseconds = 300;
const requests = boardRequests(ask);
// Each card has its own model, so an answer that arrives late never fills another card.
const models = new Map<string, BoardModel>();
const present = shallowRef<{ readonly card: CardPlaceOnWay; readonly model: BoardModel } | null>(null);
const going = shallowRef<Going | null>(null);
const isWaiting = ref(false);
const note = shallowRef<{ readonly card: Going; readonly isGone: boolean } | null>(null);
const unread = shallowRef<Going | null>(null);
const way = shallowRef<readonly Step[]>([]);
const dialog = useTemplateRef("dialog");
const title = useTemplateRef("title");
let opener: Element | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const shown = computed(() => (isWaiting.value || unread.value ? null : present.value));
const card = computed(() => shown.value?.model.opened.value ?? null);
const named = computed<CardPlaceOnWay | null>(() => unread.value ?? (isWaiting.value ? going.value : null) ?? present.value?.card ?? null);
const isOpen = computed(() => named.value !== null);
const project = computed(() => named.value?.project ?? null);
const epics = computed(() => byName(shown.value?.model.list.value?.epics ?? []));
const prefixes = computed(() => team.projects.map(({ cardPrefix }) => cardPrefix));
const prefixOf = (id: number | null) => team.projects.find((one) => one.id === id)?.cardPrefix ?? "";
const keyOf = (one: CardPlaceOnWay | null | undefined) => (one ? `${prefixOf(one.project)}-${one.number}` : "");
const bots = computed(() => team.bots.filter((bot) => bot.project === project.value));
const botName = (id: number) => team.bots.find((bot) => bot.id === id)?.name ?? "a removed bot";
const before = computed(() => way.value.at(-1) ?? null);

function modelOf(one: CardPlaceOnWay): BoardModel {
  const model = models.get(nameOfCard(one)) ?? createBoardModel(requests, () => crypto.randomUUID(), shallowRef);
  models.set(nameOfCard(one), model);
  return model;
}

// A card on the way back keeps what it had read, so its links are there at once. The others leave with the window.
const withText = new Set<string>();
function leaveCard({ card: one, model }: { readonly card: CardPlaceOnWay; readonly model: BoardModel }): void {
  const isKept = model.opened.value !== null && !model.opened.value.isGone && hasWritten(model.opened.value);
  withText[isKept ? "add" : "delete"](nameOfCard(one));
  model.close();
}

function stopWaiting(): void {
  clearTimeout(timer);
  going.value = null;
  isWaiting.value = false;
}

async function go(next: Going): Promise<void> {
  if (going.value && nameOfCard(going.value) === nameOfCard(next)) return;
  stopWaiting();
  note.value = null;
  unread.value = null;
  if (!present.value) opener = next.opener;
  const isAgain = present.value !== null && nameOfCard(present.value.card) === nameOfCard(next);
  going.value = next;
  timer = setTimeout(() => {
    if (going.value === next && next.isLast()) isWaiting.value = true;
  }, quietMilliseconds);
  const model = modelOf(next);
  if (!isAgain) await model.follow(next.project, next.number, () => going.value === next && (isWaiting.value || next.isLast()));
  if (going.value !== next) return;
  const wasWaiting = isWaiting.value;
  stopWaiting();
  if (model.opened.value) return show(next, model);
  if (present.value?.model !== model && !withText.has(nameOfCard(next))) models.delete(nameOfCard(next));
  if (model.openProblem.value === "unread" && wasWaiting) unread.value = next;
  else if (model.openProblem.value) note.value = { card: next, isGone: model.openProblem.value === "gone" };
}

async function show(next: Going, model: BoardModel): Promise<void> {
  const last = present.value;
  if (last && last.model !== model) {
    way.value = next.back ? way.value.slice(0, -1) : wayTo(way.value, { ...last.card, ...left }, next);
  }
  present.value = { card: { project: next.project, number: next.number }, model };
  if (last && last.model !== model) leaveCard(last);
  await nextTick();
  if (present.value.model !== model) return;
  if (last && last.model !== model) {
    if (dialog.value) dialog.value.scrollTop = next.back?.scroll ?? 0;
    (next.back && linkAt(dialog.value, next.back.link) || title.value)?.focus({ preventScroll: true });
  }
  if (next.isToAnswer) focusWork(card.value?.work?.kind === "waitsForCards");
  if (next.comment) document.getElementById(changeAnchor("change", next.comment))?.scrollIntoView({ block: "center" });
}

// The gray shapes can take the place of the card before the answer, and the scroll and the link go with it.
let left: Pick<Step, "scroll" | "link"> = { scroll: 0, link: null };
function goInside(label: CardPlaceOnWay): void {
  lastChoice.choose();
  left = { scroll: dialog.value?.scrollTop ?? 0, link: placeOfLink(dialog.value, document.activeElement) };
  void go({ project: label.project, number: label.number, opener: document.activeElement, isLast: lastChoice.hold(), back: null });
}

function goBack(): void {
  const step = before.value;
  if (!step) return;
  lastChoice.choose();
  void go({ project: step.project, number: step.number, opener: document.activeElement, isLast: lastChoice.hold(), back: step });
}

function closed(): void {
  stopWaiting();
  unread.value = null;
  note.value = null;
  way.value = [];
  const last = present.value;
  present.value = null;
  if (last) leaveCard(last);
  for (const name of models.keys()) if (!withText.has(name)) models.delete(name);
  if (document.activeElement && document.activeElement !== document.body && !dialog.value?.contains(document.activeElement)) return;
  const field = [...document.querySelectorAll<HTMLElement>("main .foot textarea, main h1, main h2")].find((element) => element.checkVisibility());
  const target = opener instanceof HTMLElement && opener.isConnected && opener.checkVisibility() ? opener : field;
  if (target?.matches("h1, h2")) target.tabIndex = -1;
  target?.focus({ preventScroll: true });
}

function showInBoard(): void {
  const one = named.value;
  if (!one) return;
  closeAtOnce(dialog.value);
  emit("showInBoard", one);
}

// A press that began inside, such as the selection of a text, never closes the card.
let beganOutside = false;
function isOutside({ target, clientX, clientY }: MouseEvent): boolean {
  const around = dialog.value?.getBoundingClientRect();
  return target === dialog.value && around !== undefined && (clientX < around.left || clientX > around.right || clientY < around.top || clientY > around.bottom);
}
function release(event: MouseEvent): void {
  if (beganOutside && isOutside(event)) closeAtOnce(dialog.value);
  beganOutside = false;
}

watch(() => wanted, (next) => {
  // Another card from the page begins another way.
  void go({ ...next, back: null });
}, { immediate: true });
watch(isOpen, (isNowOpen) => {
  if (isNowOpen) dialog.value?.showModal();
}, { flush: "post" });
// A card that was removed here, or that led to a conversation, closes the window.
watch(() => present.value?.model.opened.value === null, (isClosed) => {
  if (isClosed) closeAtOnce(dialog.value);
}, { flush: "sync" });
watch(() => mark, () => {
  if (present.value) void present.value.model.refresh();
});
onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <dialog v-if="isOpen" ref="dialog" class="opened window" :data-card="named ? nameOfCard(named) : undefined" :data-loses="card !== null && card.isGone && hasWritten(card)" :aria-label="`Card ${keyOf(named)}`" @cancel.prevent="closeAtOnce(dialog)" @close="closed" @pointerdown="beganOutside = isOutside($event)" @click="release">
    <header>
      <button v-if="before" type="button" class="back" :aria-label="`Back to ${keyOf(before)}`" :title="`Back to ${keyOf(before)}`" @click="goBack"><Icon name="back" /><span>{{ keyOf(before) }}</span></button>
      <h2 ref="title" tabindex="-1">{{ keyOf(named) }}</h2>
      <button v-if="boardBehind !== project" type="button" class="toBoard" aria-label="Open in Board" title="Open in Board" @click="showInBoard"><Icon name="board" /><span>Open in Board</span></button>
      <button type="button" class="round" aria-label="Close" title="Close" autofocus @click="closeAtOnce(dialog)"><Icon name="close" /></button>
    </header>
    <CardDetails v-if="card && shown" :key="nameOfCard(shown.card)" :model="shown.model" :card="card" :prefix="prefixOf(project)" :prefixes="prefixes" :bots="bots" :queue="team.queue" :is-connected="isConnected" :ask="ask" :epics="epics" :bot-name="botName" @open-card="goInside" />
    <div v-else-if="unread" class="unread">
      <p class="problem" role="alert">The card couldn't be read.</p>
      <button type="button" @click="go({ ...unread, isLast: () => true })">Try again</button>
    </div>
    <div v-else class="cardShapes" aria-hidden="true"><span></span><span></span><span></span></div>
  </dialog>
  <CardNote v-if="note" :key="nameOfCard(note.card)" :anchor="note.card.opener" :text="note.isGone ? `${keyOf(note.card)} isn't on the board anymore.` : `The card couldn't be read.`" :can-try-again="!note.isGone" @again="go({ ...note.card, isLast: () => true })" @hide="note = null" />
</template>
