<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch, watchEffect } from "vue";
import type { InboxView } from "../../contract/inbox.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { TeamState } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { waitsInTitle } from "../page-title.ts";
import { boardRequests } from "../board/requests.ts";
import { lastChoice } from "../last-choice.ts";
import { needsChoice } from "../old/text.ts";
import { useFolderChanges } from "../team/folder/asked.ts";
import { missingCode } from "../team/folder/text.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import { openOrders, openTerminals, stillRefused, type Refused } from "../team/refused.ts";
import type { Away } from "../away/model.ts";
import NightPart from "../away/NightPart.vue";
import { interruptionText } from "../team/text.ts";
import QuestionBox from "../questions/QuestionBox.vue";
import { useQuestions } from "../questions/models.ts";
import { wantedText } from "../reply.ts";
import { crashRequests, createCrashModel, type CrashState } from "./crash-model.ts";
import { keyOfCrash } from "./crash-text.ts";
import { crashesOf, cutRows, withoutCuts } from "./crashes.ts";
import CrashLine from "./CrashLine.vue";
import InboxLine from "./InboxLine.vue";
import type { BrowsersModel, BrowsersState } from "../browsers/model.ts";
import NewBrowsersLine from "../browsers/NewBrowsersLine.vue";
import { newBrowsersKey, type NewBrowsers } from "../browsers/text.ts";
import { createNotices, type Notice } from "./new-items.ts";
import { inboxNotices, nothingWaits, partsOf, shownLines, unseenText, type Action, type Place, type ShownLine } from "./lines.ts";
import { createSamePlace } from "./same-place.ts";
import { waitsIn } from "./waits.ts";

const { inbox, away, team, rooms, rows, areAgentsLive, isShown, now, ask, newBrowsers, browsersModel } = defineProps<{ readonly newBrowsers: NewBrowsers | null; readonly browsers: BrowsersState; readonly browsersModel: BrowsersModel; readonly inbox: InboxView | null; readonly away: Away; readonly team: NonNullable<TeamState>; readonly rooms: readonly RoomView[]; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly isConnected: boolean; readonly isShown: boolean; readonly now: number; readonly ask: Ask; readonly canOpen: (place: Place) => boolean }>();
const emit = defineEmits<{ open: [place: Place]; look: []; readNight: [] }>();

const questions = useQuestions();
const answering = ref<number | null>(null);
const answeringBot = computed(() => (team.kind === "ready" ? (team.bots.find(({ id }) => id === answering.value) ?? null) : null));
const terminalOf = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const box = useTemplateRef<InstanceType<typeof QuestionBox> | InstanceType<typeof QuestionBox>[]>("box");

// The box would come back under the pointer, with its options already working.
watch(() => isShown, (isHere) => !isHere && (answering.value = null));
// Only the user opens a box here, also for the next question of the same bot.
watch(() => [answering.value, answeringBot.value?.questions.open?.request] as const, ([bot, next], [previous, before]) => {
  if (bot !== null && bot === previous && next && next !== before) answering.value = null;
});

async function answerHere(bot: number): Promise<void> {
  answering.value = answering.value === bot ? null : bot;
  await nextTick();
  [box.value].flat()[0]?.focus();
}

function putInMessage(bot: number, text: string): void {
  wantedText.value = { bot, text };
  emit("open", { kind: "conversation", bot, target: null });
}

const sending = ref(false);
const question = shallowRef<{ readonly line: string; readonly action: Action } | null>(null);
const refused = shallowRef<Refused | null>(null);
const folderChanges = useFolderChanges();
// The folder that was missing is another one now.
watch(folderChanges.done, (done) => {
  if (done && refused.value?.refusal.code === missingCode) refused.value = null;
});

const noon = computed(() => new Date(now).setHours(12, 0, 0, 0));
const known = computed(() => (inbox && team.kind === "ready" ? { inbox: withoutCuts(inbox), about: { team, rooms, now: noon.value, askedBy: questions.textOf } } : null));
const isLineOpen = computed(() => lines.value.some((line) => line.question === answering.value));
const lines = computed(() => (known.value ? shownLines(known.value.inbox, known.value.about) : []));
const count = computed(() => (known.value ? waitsIn(known.value.inbox) + (newBrowsers ? 1 : 0) : 0));

const states = shallowRef<ReadonlyMap<number, CrashState>>(new Map());
const unopened: CrashState = { isOpen: false, isSending: false, said: null, problem: null };
const crashModel = createCrashModel({
  requests: crashRequests((path, body) => ask(path, body)),
  crashOf: (id) => crashesOf(inbox).find(({ crash }) => crash === id) ?? null,
  isPaused: () => team.kind === "ready" && team.queue.pause !== null,
  wait: (milliseconds) => new Promise((resolve) => void setTimeout(resolve, milliseconds)),
  onChange: (next) => (states.value = next),
});
// The answer to the last click stays after its crash left, until the user leaves the Inbox.
const crashes = computed(() => {
  const present = crashesOf(inbox).map((crash) => ({ id: crash.crash, crash, rows: known.value && inbox ? cutRows(crash, inbox, known.value.about) : [] }));
  const gone = [...states.value].filter(([id, { said }]) => said !== null && !present.some((one) => one.id === id)).map(([id]) => ({ id, crash: null, rows: [] }));
  return known.value ? [...gone, ...present] : [];
});
const parts = computed(() => {
  const { waiting, toKnow } = partsOf(known.value?.inbox ?? { lines: [], areQuestionsKnown: true, botsWithNameOfUser: [] }, lines.value);
  // What a crash that is solved says stays for a while, and waits for nobody.
  return [{ title: count.value ? "Waiting for you" : undefined, isWaiting: true, browsers: newBrowsers, crashes: crashes.value, lines: waiting }, { title: "Good to know", isWaiting: false, browsers: null, crashes: [], lines: toKnow }];
});
const crashLines = useTemplateRef<InstanceType<typeof CrashLine>[]>("crashLines");
const placeIn = (line: string) => lines.value.find(({ key }) => key === line)?.place ?? null;
watch(() => isShown, (isHere) => !isHere && crashModel.forget());

async function goOn(crash: number): Promise<void> {
  if (!(await crashModel.goOn(crash))) return;
  await nextTick();
  await crashLines.value?.find((line) => line.id === crash)?.answered();
}

async function closeCrash(crash: number): Promise<void> {
  if (!(await crashModel.close(crash))) return;
  await nextTick();
  if (document.activeElement === document.body) section.value?.focus({ preventScroll: true });
}

const notices = computed(() => (known.value ? inboxNotices(known.value.inbox, known.value.about) : []));

const warning = computed(() => {
  const asked = question.value?.action.question?.warning ?? null;
  if (asked === null || typeof asked === "string") return asked;
  return interruptionText(rows.find(({ address }) => address === asked.closes) ?? null, areAgentsLive);
});

// The state can show that it is done before the lost answer arrives, so this also runs for each new refusal.
watchEffect(() => {
  if (refused.value) refused.value = stillRefused(refused.value, openTerminals(rows, team.kind === "ready" ? team.bots : []), openOrders(team.kind === "ready" ? team.bots : []), areAgentsLive);
});

const said = ref("");
let leaving: { readonly line: string; readonly at: number } | null = null;
const rowsShown = () => [...(section.value?.querySelectorAll<HTMLElement>("[data-line]") ?? [])];

async function focusLine(at: number): Promise<void> {
  await nextTick();
  if (!isShown || document.activeElement !== document.body) return;
  const left = rowsShown();
  (left[at] ?? left.at(-1) ?? section.value)?.focus({ preventScroll: true });
}

// The line can leave before or after the answer of the server.
async function focusNext(): Promise<void> {
  await nextTick();
  if (!leaving || sending.value || lines.value.some(({ key }) => key === leaving?.line)) return;
  const { at } = leaving;
  leaving = null;
  await focusLine(at);
}
watch(lines, focusNext);

// The line doesn't say which message has the question, and the card does.
async function seeQuestion({ bot, project, number }: NonNullable<ShownLine["asked"]>): Promise<void> {
  lastChoice.choose();
  const isLast = lastChoice.hold();
  const sent = await boardRequests(ask).card(project, number);
  if (!isLast()) return;
  const delivery = sent.kind === "done" ? sent.answer.work?.delivery : null;
  emit("open", { kind: "conversation", bot, target: typeof delivery === "number" ? { delivery, what: "answer" } : null });
}

async function answerBrowsers(upTo: number): Promise<void> {
  const at = rowsShown().findIndex((one) => one.dataset["line"] === newBrowsersKey);
  if (await browsersModel.see(upTo)) await focusLine(at);
}

async function send(line: string, action: Action): Promise<void> {
  const row = crashes.value.flatMap(({ rows: cut }) => cut).find(({ key }) => key === line);
  const place = row ? ({ kind: "conversation", bot: row.bot } as const) : placeIn(line);
  if (sending.value) return;
  sending.value = true;
  refused.value = null;
  if (action.done) leaving = { line, at: rowsShown().findIndex((one) => one.dataset["line"] === line) };
  const sent = await action.send(ask);
  sending.value = false;
  if (action.done && sent.kind === "done") said.value = action.done;
  if (sent.kind === "refused") leaving = null;
  void focusNext();
  if (sent.kind === "done") question.value = null;
  const bot = sent.kind === "refused" && place?.kind === "conversation" ? place.bot : null;
  if (sent.kind === "refused" && bot !== null && needsChoice(sent.refusal.code, (team.kind === "ready" && team.bots.find(({ id }) => id === bot)) || null)) return emit("open", { kind: "conversation", bot, target: null });
  if (sent.kind === "refused") refused.value = { key: line, refusal: sent.refusal, wasOpen: false };
}

function start(line: string, action: Action): void {
  refused.value = null;
  if (action.question) question.value = { line, action };
  if (!action.question) void send(line, action);
}

const section = useTemplateRef("section");

const samePlace = createSamePlace(() => performance.now());
const changes = new MutationObserver(samePlace.moved);
onMounted(() => section.value && changes.observe(section.value, { childList: true, subtree: true }));
onUnmounted(() => changes.disconnect());
function stopStray(event: MouseEvent): void {
  const button = event.target instanceof Element ? event.target.closest("button") : null;
  if (!button || !samePlace.isStray({ x: event.clientX, y: event.clientY, button, isPointer: event.detail > 0 })) return;
  event.preventDefault();
  event.stopPropagation();
}
const permission = ref("Notification" in window ? Notification.permission : "denied");

async function askPermission(): Promise<void> {
  permission.value = await Notification.requestPermission();
}

async function goTo(line: string | null): Promise<void> {
  window.focus();
  emit("look");
  await nextTick();
  const row = [...(section.value?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].find((one) => one.dataset["line"] === line) ?? section.value;
  row?.scrollIntoView({ block: "center" });
  row?.focus({ preventScroll: true });
}

function show({ title, body, tag, line }: Notice): void {
  const notification = new Notification(title, { body, tag });
  notification.addEventListener("click", () => {
    notification.close();
    void goTo(line);
  });
}

const look = createNotices({
  storage: () => localStorage,
  isInUse: () => document.visibilityState === "visible" && document.hasFocus(),
  isAllowed: () => "Notification" in window && Notification.permission === "granted",
  after: (milliseconds, work) => void setTimeout(work, milliseconds),
  show,
});
watch(known, (seen) => seen && look({ team: seen.about.team.id, inbox: seen.inbox, nameOf: (bot) => seen.about.team.bots.find(({ id }) => id === bot)?.name ?? null }), { immediate: true });
defineExpose({ goTo });
watchEffect(() => (waitsInTitle.value = count.value));
onUnmounted(() => (waitsInTitle.value = 0));
</script>

<template>
  <section ref="section" aria-labelledby="inbox-title" tabindex="-1" @click.capture="stopStray">
    <header>
      <h2 id="inbox-title">Inbox <span v-if="count" class="count">{{ count }}</span></h2>
      <button v-if="permission === 'default'" type="button" @click="askPermission">Notify me of new items</button>
    </header>
    <p class="hidden" role="status">{{ said }}</p>
    <p v-if="!known" class="problem" role="alert">The app can't read the Inbox now.</p>
    <p v-for="notice in notices" :key="notice" class="notice">{{ notice }}</p>
    <QuestionBox v-if="answeringBot && !isLineOpen" :key="answeringBot.id" :bot="answeringBot" :now="now" :is-connected="isConnected" :has-terminal="terminalOf(answeringBot.address) !== null" is-alone :answered-at="0" :last-message-at="0" @open-terminal="emit('open', { kind: 'terminal', address: answeringBot.address ?? '' })" @to-field="section?.focus({ preventScroll: true })" @to-message="(text) => putInMessage(answeringBot!.id, text)" />
    <template v-for="part in parts" :key="String(part.isWaiting)">
      <h3 v-if="part.title && (part.browsers || part.lines.length || part.crashes.length)" class="inboxPart">{{ part.title }}</h3>
      <ul v-if="part.browsers || part.lines.length || part.crashes.length" class="list" :aria-label="part.title">
        <NewBrowsersLine v-if="part.browsers" :shown="part.browsers" :state="browsers" :model="browsersModel" :is-connected="isConnected" @answer="answerBrowsers" />
        <CrashLine v-for="{ id, crash, rows: cut } in part.crashes" :id="id" ref="crashLines" :key="keyOfCrash(id)" :line="keyOfCrash(id)" :crash="crash" :rows="cut" :state="states.get(id) ?? unopened" :refused="refused && !question ? { key: refused.key, message: refused.refusal.message } : null" :is-connected="isConnected" :is-sending="sending" :now="now" @toggle="crashModel.toggle(id)" @go-on="goOn(id)" @close="closeCrash(id)" @act="start" @open="(place) => emit('open', place)" />
        <InboxLine v-for="line in part.lines" :key="line.key" :line="line" :refusal="refused?.key === line.key && !question ? refused.refusal.message : null" :is-without-folder="refused?.key === line.key && refused.refusal.code === missingCode && line.place?.kind === 'conversation'" :is-sending="sending" :can-open="line.place !== null && canOpen(line.place)" @see-question="seeQuestion" @act="(action) => start(line.key, action)" @open="(place) => emit('open', place)" :is-answering="line.question !== undefined && line.question === answering" @answer="answerHere" @change-folder="line.place?.kind === 'conversation' && folderChanges.ask(line.place.bot, true)">
          <QuestionBox v-if="line.question !== undefined && line.question === answering && answeringBot" ref="box" :key="answeringBot.id" :bot="answeringBot" :now="now" :is-connected="isConnected" :has-terminal="terminalOf(answeringBot.address) !== null" is-alone :answered-at="0" :last-message-at="0" @open-terminal="emit('open', { kind: 'terminal', address: answeringBot.address ?? '' })" @to-field="section?.focus({ preventScroll: true })" @to-message="(text) => putInMessage(answeringBot!.id, text)" />
        </InboxLine>
      </ul>
      <p v-if="known && part.isWaiting && !count" class="empty">{{ nothingWaits }}</p>
    </template>
    <p v-if="known" class="empty">{{ unseenText }}</p>
    <NightPart v-if="known && inbox" :away="away" :inbox="inbox" :lines="lines" :team="known.about.team" :is-shown="isShown" :now="now" :can-open="canOpen" @open="(place) => emit('open', place)" @retry="emit('readNight')" />
    <ConfirmDialog
      v-if="question?.action.question"
      :key="question.action.label"
      :title="question.action.question.title"
      :warning="warning"
      :text="question.action.question.text"
      :action="question.action.question.action"
      back="Keep it"
      :refusal="refused?.refusal.message ?? null"
      :is-sending="sending"
      @confirm="send(question.line, question.action)"
      @close="question = null"
    />
  </section>
</template>
