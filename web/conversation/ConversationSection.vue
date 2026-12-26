<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import type { ConversationEntry } from "../../contract/conversation.ts";
import type { BotQueue } from "../../contract/queue.ts";
import type { BotView, TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { useCardLabels } from "../board/useCardLabels.ts";
import type { Ask } from "../connection.ts";
import EndButton from "../EndButton.vue";
import { followEnd } from "../following.ts";
import { isTouch } from "../suggestions/enter.ts";
import { provideArea } from "../files/area.ts";
import { holdPlace } from "../holding.ts";
import { useDrop } from "../images/useDrop.ts";
import { lastChoice } from "../last-choice.ts";
import type { Item } from "../motion/arrivals.ts";
import { useArrivals } from "../motion/useArrivals.ts";
import type { BotRow } from "../list/bot-row.ts";
import { cssColorOf } from "../bots/colors.ts";
import { useLook } from "../bots/looks.ts";
import PermissionBox from "../permissions/PermissionBox.vue";
import { useQuestions } from "../questions/models.ts";
import QuestionBox from "../questions/QuestionBox.vue";
import { focusChoice, useOldModels } from "../old/models.ts";
import OldChoice from "../old/OldChoice.vue";
import { needsChoice, worksText } from "../old/text.ts";
import { useActive } from "../projects/active.ts";
import { replyInConversation, wantedText } from "../reply.ts";
import { keepSame } from "../same.ts";
import type { SuggestedProject } from "../suggestions/model.ts";
import { useTeamActions } from "../team/actions.ts";
import { isArchived, sinceText } from "../team/archive.ts";
import { useArchiving } from "../team/archiving.ts";
import BringBack from "../team/BringBack.vue";
import { stoppedByOf } from "../team/bot-orders.ts";
import LetterForm from "../team/LetterForm.vue";
import ModelLine from "../team/model/ModelLine.vue";
import { changeBot, keepOff } from "../team/requests.ts";
import { botText } from "../team/text.ts";
import ConversationEntries from "./ConversationEntries.vue";
import { awayFromEnd } from "./chosen.ts";
import { createConversationModel, type Finding, lastMessageAtOf } from "./model.ts";
import type { OpenedBotConversation } from "./open.ts";
import { useFolderChanges } from "../team/folder/asked.ts";
import ProblemBox from "./ProblemBox.vue";
import { queuesIn } from "./queues.ts";
import { conversationRequests, sentRequests } from "./requests.ts";
import { goesToLast, goesToStart, moveAfter } from "./scroll.ts";
import { createSeen } from "./seen.ts";
import { standOf } from "./stand.ts";
import StandLine from "./StandLine.vue";
import { lastStopOf } from "./stop.ts";
import type { Target } from "./target.ts";
import type { Other } from "./between.ts";
import { drawnOf, topOf } from "./drawn.ts";
import { type Row, rowsOf } from "./signs.ts";
import { emptyText, linesOf, notReadText, shownOf } from "./text.ts";
import { runsIn } from "./run-state.ts";
import { provideRunStates } from "./useRunStates.ts";
import { createEntered, enteredNotice } from "./during-work.ts";
import { partedBy } from "./waiting.ts";
import WaitingMessages from "./WaitingMessages.vue";
import { unlessRefused } from "../refused.ts";

const { team, bot, project, chosen, row, agent, rows, areAgentsLive, isConnected, now, noon, mark, ask } = defineProps<{ readonly team: TeamView; readonly bot: BotView; readonly project: SuggestedProject; readonly chosen: OpenedBotConversation; readonly row: BotRow; readonly agent: AgentRow | null; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly isConnected: boolean; readonly now: number; readonly noon: number; readonly mark: string | null; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [card: Pick<CardLabel, "project" | "number">]; openQuote: [bot: number, quote: ShownQuote]; openOther: [other: Other]; openTerminal: [row: AgentRow]; showWork: []; showReminders: [] }>();

const millisecondsBetweenReads = 2000;
const nearTheStart = 200;
const aboveFound = 84;
const untilLooking = 300;

const lookOfBot = useLook(() => bot.id);
const model = createConversationModel(conversationRequests(ask), sentRequests(ask), (bots) => queuesIn(team.queue, bots), shallowRef);
const conversation = computed(() => model.conversation.value);
// Each state brings new objects, and most of the times they say the same. What the messages read keeps its value, so none is drawn again.
const queue = computed((before?: BotQueue | null) => keepSame(before, team.queue.bots.find((one) => one.bot === bot.id) ?? null));
const botName = computed(() => bot.name);
const known = computed(() => conversation.value?.entries ?? []);
const parted = computed(() => partedBy(known.value, queue.value));
const sendsDuringWork = computed(() => team.projects.find(({ id }) => id === bot.project)?.sendsDuringWork ?? false);
const enteredNow = createEntered();
const saidEntered = ref("");
// The same words are only said again after the line was empty.
watch([known, queue], async () => {
  if (!enteredNow(known.value, queue.value?.deliveries ?? []).length) return;
  saidEntered.value = "";
  await nextTick();
  saidEntered.value = enteredNotice(bot.name);
}, { immediate: true });
const ownPrefix = computed(() => team.projects.find(({ id }) => id === bot.project)?.cardPrefix ?? "");
const entries = computed(() => shownOf(parted.value.entries, botName.value, noon, ownPrefix.value));
const firstNew = ref<string | null>(null);
provideRunStates(() => ({ ask, bot: bot.id, runs: runsIn(entries.value), mark, isConnected }), () => ({ now, isPaused: team.queue.pause !== null }));
const lines = computed(() => linesOf(entries.value, firstNew.value, noon));
const rowsOfAll = computed((before?: readonly Row[]) => rowsOf(lines.value, before));
// A long conversation takes much longer to draw whole, so only its last rows are drawn, and the ones before when the user comes near them.
const reached = ref<string | null>(null);
const drawing = ref(0);
const drawn = computed((before?: { readonly drawing: number; readonly rows: readonly Row[] }) => ({ drawing: drawing.value, rows: drawnOf(rowsOfAll.value, before?.drawing === drawing.value ? before.rows : [], reached.value) }));
const hasUndrawn = computed(() => drawn.value.rows.length < rowsOfAll.value.length);
const prefixText = computed(() => team.projects.map(({ cardPrefix }) => cardPrefix).join("\n"));
const prefixes = computed(() => prefixText.value.split("\n"));
const botIds = computed(() => team.bots.map(({ id }) => id).join(" "));
const bots = computed(() => new Set(botIds.value.split(" ").map(Number)));
const labels = useCardLabels(ask, () => [...entries.value.flatMap((entry) => (entry.kind === "steps" || entry.kind === "answered" ? [] : [entry.text])), ...parted.value.waiting.map(({ text }) => text)], () => prefixes.value, () => mark);
const empty = computed(() => conversation.value && !parted.value.waiting.length && emptyText(conversation.value));
const isReady = computed(() => conversation.value?.isLoaded && !entries.value.length && !parted.value.waiting.length && !conversation.value.problem && conversation.value.older === null);
const questions = useQuestions();
const folderChanges = useFolderChanges();
const oldModels = useOldModels();
const old = oldModels.of(bot.id);
const isKept = computed(() => isArchived(bot));
const isOff = computed(() => bot.state.kind === "off");
const isWorking = computed(() => oldModels.factsOf(bot.id)?.isWorking !== false);
const isChoosing = computed(() => !isKept.value && bot.canChooseConversation && old.hasChoice() && (isOff.value || old.isOpen.value));
const stoppedBy = computed(() => stoppedByOf(bot));
// Without this, the user could begin a new conversation before the page knows that there are old ones.
const isReadingFolder = computed(() => !isKept.value && isOff.value && bot.canChooseConversation && old.reading.value.kind === "notRead");
const again = computed(() => {
  // The bot can be on before the answer to the choice arrives, and that answer closes the list.
  if (isOff.value || old.isSending.value || !bot.canChooseConversation || !old.hasChoice()) return null;
  if (old.isOpen.value) return "Keep this one";
  return isWorking.value ? null : "Choose another";
});
const stand = computed(() => {
  const own = standOf(bot, row, agent, now);
  if (isReadingFolder.value) return { ...own, canTurnOn: false };
  // The box above has the button.
  if (!isChoosing.value) return stoppedBy.value ? { ...own, canTurnOn: false } : own;
  if (isOff.value) return { ...own, text: "Off. Choose a conversation above.", time: null, canTurnOn: false };
  return areAgentsLive && isWorking.value ? { ...own, text: worksText(bot.name), time: null, isWork: false } : own;
});
const page = window;
const area = useTemplateRef("area");
const letter = useTemplateRef("letter");
const { isOver, on: drops } = useDrop((files) => letter.value?.addImages(files));
const permission = useTemplateRef("permission");
const question = useTemplateRef("question");
const { hasNewBelow, isFar, isAtEnd, toEnd, toTop, measure, placed } = followEnd(area);
provideArea(area, { isAtEnd, toEnd, measure });
const found = ref<string | null>(null);
// The messages that were open while they waited. They stay open when the conversation has them.
const openWaits = new Set<number>();
const foundWaiting = ref<number | null>(null);
const isMissing = ref(false);
// An old part doesn't show what belongs after the last message, because it would seem to answer an old one.
const isAway = computed(() => conversation.value?.hasNewer ?? false);
const isLooking = ref(false);
const tryAgain = shallowRef<(() => void) | null>(null);
const needsUser = computed(() => bot.permissions.open !== null || bot.questions.open !== null || bot.state.kind === "asking");
const { send, refusalOf } = useTeamActions();
const { failed: notBack } = useArchiving();

// The bottom of an old part isn't the end, and what is read there enters below it.
let isReadingBelow = false;
const isAtLast = (): boolean => isAtEnd() && !isAway.value && !isReadingBelow;

// The box of a permission grows when its command arrives, and the one of a question with what the user writes.
const boxSize = new ResizeObserver(() => isAtLast() && toEnd());
watch(() => [permission.value?.$el, question.value?.$el] as readonly (HTMLElement | undefined)[], (boxes) => {
  boxSize.disconnect();
  boxes.forEach((element) => element && boxSize.observe(element));
}, { flush: "post" });
const lastMessageAt = computed(() => lastMessageAtOf(conversation.value?.entries ?? []));
const answeredAt = computed(() => conversation.value?.entries.findLast(({ kind }) => kind === "answered")?.atMilliseconds ?? 0);
const ownRow = computed(() => rows.find(({ address }) => address === bot.address) ?? null);

async function drawMore(element: HTMLElement): Promise<void> {
  await holdPlace(element, isAtLast(), toEnd, () => {
    reached.value = topOf(drawn.value.rows);
    return nextTick();
  });
}

// There is always one screen above the view, so who scrolls up finds the messages already there.
async function drawAbove(): Promise<void> {
  const { value: element } = area;
  if (!element?.clientHeight || !hasUndrawn.value || element.scrollTop >= element.clientHeight) return;
  await drawMore(element);
  await drawAbove();
}

async function showEarlier(): Promise<void> {
  if (!hasUndrawn.value) return model.readOlder();
  if (area.value) await drawMore(area.value);
}

// The browser would stop at the first row that is drawn.
async function pressed(event: KeyboardEvent): Promise<void> {
  if (isAway.value && goesToLast(event)) {
    event.preventDefault();
    return showNewest();
  }
  if (!hasUndrawn.value || !goesToStart(event)) return;
  event.preventDefault();
  reached.value = topOf(rowsOfAll.value);
  await nextTick();
  toTop();
}

// Who closes a long message can come near the top without a scroll.
function toggled(): void {
  measure();
  void drawAbove();
}

const areaSize = new ResizeObserver(() => void drawAbove());
watch(area, (element) => {
  areaSize.disconnect();
  if (element) areaSize.observe(element);
}, { flush: "post" });

async function scrolled(): Promise<void> {
  measure();
  await drawAbove();
  if (area.value?.clientHeight && area.value.scrollTop < nearTheStart && conversation.value?.failed !== "older") await model.readOlder();
  if (conversation.value?.failed !== "newer") await readBelow();
}

async function readLater(): Promise<void> {
  isReadingBelow = true;
  await model.readLater();
  await nextTick();
  measure();
  isReadingBelow = false;
}

async function readBelow(): Promise<void> {
  const { value: element } = area;
  if (isReadingBelow || !isAway.value || !element?.clientHeight || element.scrollHeight - element.scrollTop - element.clientHeight >= element.clientHeight) return;
  await readLater();
  if (conversation.value?.failed !== "newer") await readBelow();
}

async function showLater(): Promise<void> {
  await readLater();
  await readBelow();
}

function scrollTo(selector: string): void {
  const element = area.value;
  const entry = element?.querySelector<HTMLElement>(selector);
  if (!element || !entry) return;
  element.scrollTop += entry.getBoundingClientRect().top - element.getBoundingClientRect().top - aboveFound;
  placed();
}

// A question taller than the area is read from its beginning.
function toQuestion(): void {
  const [element, box] = [area.value, area.value?.querySelector<HTMLElement>(".questionBox")];
  if (!element || !box) return toEnd();
  if (box.offsetHeight > element.clientHeight - aboveFound) scrollTo(".questionBox");
  else if (isAtEnd()) toEnd();
  else if (box.getBoundingClientRect().top < element.getBoundingClientRect().top + aboveFound) scrollTo(".questionBox");
}

// A new message takes the conversation to its end first.
async function showHeld(): Promise<void> {
  await new Promise(requestAnimationFrame);
  const [around, message] = [area.value?.getBoundingClientRect(), area.value?.querySelector(".waitingOne.isHeld")?.getBoundingClientRect()];
  if (around && message && (message.top < around.top || message.bottom > around.bottom)) scrollTo(".waitingOne.isHeld");
}

function questionShown(isNew: boolean): void {
  if (isReadingBelow) return;
  if (!isNew || isAtEnd()) toQuestion();
  else hasNewBelow.value = true;
}

function toAnswer(): void {
  question.value?.focus();
  if (!area.value?.querySelector(".questionBox")) return;
  scrollTo(".questionBox");
  toQuestion();
}

// It opens at the end, or at the first answer not seen when this one begins above the window.
function toFirstNew(): void {
  const line = area.value?.querySelector(".newLine");
  if (line && area.value && line.getBoundingClientRect().top < area.value.getBoundingClientRect().top + aboveFound) scrollTo(".newLine");
}

watch(
  () => model.conversation.value,
  async (next, previous) => {
    if (isChoosing.value) return;
    if (next?.part !== previous?.part) {
      drawing.value += 1;
      reached.value = next?.found ?? null;
    }
    const move = moveAfter(previous, next, isAtEnd());
    const element = area.value;
    const fromTheEnd = element ? element.scrollHeight - element.scrollTop : 0;
    await nextTick();
    if (move === "end") toEnd();
    else if (move === "keepLine" && element) element.scrollTop = element.scrollHeight - fromTheEnd;
    else if (move === "offer") hasNewBelow.value = true;
    if (next?.isLoaded && !previous?.isLoaded && !chosen.target) toFirstNew();
    await drawAbove();
  },
);

// A label is longer than its key, and the messages that wait change with their state, so what is above and below grows.
watch([labels, () => parted.value.waiting, () => row.state, () => JSON.stringify(bot.model.change)], async () => {
  if (area.value) await holdPlace(area.value, isAtLast(), toEnd, () => nextTick());
});

const itemOf = (entry: ConversationEntry): readonly Item[] => {
  if (entry.kind === "reply") return [{ key: entry.id, by: "bot" }];
  if (entry.kind === "sent") return [{ key: entry.id, by: "bot" }];
  if (entry.kind === "typed") return [{ key: entry.id, by: "user" }];
  if (entry.kind === "room") return [{ key: `delivery-${entry.delivery}`, by: "bot" }];
  return entry.kind === "message" ? [{ key: `delivery-${entry.delivery}`, by: entry.author.kind }] : [];
};
// A message that waits is the same one when the conversation has it.
const closing = useArrivals({
  area,
  items: () => [...parted.value.entries.flatMap(itemOf), ...parted.value.waiting.map(({ delivery }) => ({ key: `delivery-${delivery.id}`, by: delivery.author.kind }))],
  place: () => (conversation.value?.isLoaded && !isChoosing.value && !isAway.value ? `${conversation.value.bot} ${conversation.value.replacements} ${conversation.value.part}` : null),
  question: () => [row.state, ownRow.value?.situation, bot.state.kind, bot.permissions.open !== null, bot.questions.open?.request, questions.textOf(bot.id) !== null].join(" "),
  isConnected: () => isConnected,
  isAtEnd,
  toEnd: () => (area.value?.querySelector(".questionBox") ? toQuestion() : toEnd()),
});
// The conversation has the answer a moment after the question leaves.
watch(() => bot.questions.last?.request, () => void model.poll());

// Only what takes long is said.
let looking: ReturnType<typeof setTimeout> | undefined;
function endLooking(): void {
  clearTimeout(looking);
  isLooking.value = false;
}

async function showEnd(): Promise<boolean> {
  endLooking();
  found.value = null;
  tryAgain.value = null;
  const taken = await model.toEnd();
  if (taken === "failed") tryAgain.value = () => void showEnd();
  await nextTick();
  return taken === "taken";
}

const focusEnd = () => (isTouch(page) ? area.value : letter.value)?.focus();
const keptBox = useTemplateRef("keptBox");
// The field takes the place of the button that brought the bot back.
watch(isKept, async () => {
  if (!keptBox.value?.contains(document.activeElement)) return;
  await nextTick();
  focusEnd();
});

async function showNewest(): Promise<void> {
  if (!needsUser.value) {
    focusEnd();
    await showEnd();
    return;
  }
  const isLast = lastChoice.hold();
  if ((await showEnd()) && isLast()) toNeed();
}

function toNeed(): void {
  if (bot.permissions.open) return permission.value?.focus();
  if (questions.textOf(bot.id) !== null) return toAnswer();
  focusEnd();
}

const isWaiting = (target: Target): boolean => parted.value.waiting.some(({ delivery }) => delivery.id === target.delivery);

// A message that waits is after the end.
async function look(target: Target): Promise<Finding> {
  if (!isWaiting(target)) return model.find(target);
  if (!model.isAway()) await model.poll();
  else {
    const taken = await model.toEnd();
    if (taken !== "taken") return { kind: taken };
  }
  return isWaiting(target) ? { kind: "missing" } : model.find(target);
}

async function goTo(target: Target): Promise<void> {
  tryAgain.value = null;
  endLooking();
  looking = setTimeout(() => (isLooking.value = true), untilLooking);
  const isLast = lastChoice.hold();
  const before = conversation.value?.part;
  const finding = await look(target);
  if (chosen.target !== target) return;
  endLooking();
  if (finding.kind === "replaced") return;
  if (finding.kind === "failed") {
    tryAgain.value = () => void goTo(target);
    return;
  }
  foundWaiting.value = isWaiting(target) ? target.delivery : null;
  isMissing.value = finding.kind === "missing" && foundWaiting.value === null;
  found.value = finding.kind === "there" ? finding.entry : null;
  reached.value = found.value ?? reached.value;
  await nextTick();
  scrollTo(".entry.found, .waitingList .found");
  // The message is read first, and not the field.
  if (conversation.value?.part !== before && isLast()) area.value?.querySelector<HTMLElement>(".entry.found")?.focus({ preventScroll: true });
  await drawAbove();
  await readBelow();
}

const isActive = useActive();
const isVisible = ref(document.visibilityState === "visible");
const see = () => (isVisible.value = document.visibilityState === "visible");
document.addEventListener("visibilitychange", see);
const isWatched = computed(() => isActive.value && isVisible.value);
watch(isWatched, (isBack) => isBack && model.lookAgain());
watch(() => isAway.value && isActive.value, (isElsewhere) => (isElsewhere ? awayFromEnd.add(bot.id) : awayFromEnd.delete(bot.id)));

watch(
  () => chosen.opening,
  () => {
    firstNew.value = bot.unseenAnswer?.entry ?? null;
    // Who left it at its end finds the end again, so the rows above it can go.
    if (!isAtEnd()) return;
    drawing.value += 1;
    reached.value = null;
  },
  { immediate: true },
);
watch(
  () => chosen,
  async ({ target, saved, isToWrite, isToTerminal, isToAnswer }) => {
    found.value = null;
    foundWaiting.value = null;
    isMissing.value = !target && saved !== null;
    tryAgain.value = null;
    endLooking();
    const isBack = !target && model.isAway();
    void model.show(bot.id, target !== null);
    if (target) void goTo(target);
    const end = isBack ? showEnd() : null;
    if (isToAnswer) {
      const isLast = lastChoice.hold();
      await end;
      if (!isLast()) return;
    }
    await nextTick();
    if (!isToWrite || !lastChoice.canTakeFocus()) return;
    if (isToAnswer && bot.permissions.open) return permission.value?.focus();
    if (isToAnswer && questions.textOf(bot.id) !== null) return toAnswer();
    const toTerminal = isToTerminal ? area.value?.querySelector<HTMLElement>(".toTerminal") : null;
    (toTerminal ?? letter.value)?.focus();
  },
  { immediate: true },
);

// The old program may be closed now, so the list is read again each time that the user opens the bot.
watch(
  () => [chosen.opening, isActive.value, isConnected, isOff.value, bot.canChooseConversation] as const,
  ([opening, isHere, isThere, , canChoose], before) => {
    if (before && before[0] !== opening) old.forget();
    if (before?.[4] && !canChoose) void old.leave();
    if (isHere && isThere && canChoose) void old.read();
  },
  { immediate: true },
);
watch(isChoosing, async (isShown) => {
  await nextTick();
  if (isShown) toTop();
  else toEnd();
}, { immediate: true });

async function chooseAgain(): Promise<void> {
  if (old.isOpen.value) {
    old.close();
    await nextTick();
    return document.getElementById("choose-another")?.focus();
  }
  old.open();
  await nextTick();
  focusChoice();
}

async function started(work: Promise<boolean>): Promise<void> {
  const isLast = lastChoice.hold();
  if ((await work) && isLast() && isActive.value) letter.value?.focus();
}

async function turnOn(): Promise<void> {
  old.forget();
  await send(`bot ${bot.id}`, () => changeBot(ask, bot.id, "start"));
  const refusal = refusalOf(`bot ${bot.id}`);
  if (refusal && needsChoice(refusal.code, bot)) void old.read();
}

// The box leaves with its button, so the focus goes on in the field.
let pressedOrder: number | null = null;
async function fromBox(act: () => Promise<void>): Promise<void> {
  pressedOrder = stoppedBy.value?.order ?? null;
  const isLast = lastChoice.hold();
  await act();
  if (!refusalOf(`bot ${bot.id}`) && isLast() && isActive.value) letter.value?.focus();
}

// The box can also leave after an answer that was lost.
watch(() => stoppedBy.value?.order, async (_order, before) => {
  if (before === undefined || before !== pressedOrder) return;
  await nextTick();
  if (isActive.value && document.activeElement === document.body) letter.value?.focus();
});

const keepItOff = (order: number) => fromBox(() => send(`bot ${bot.id}`, () => keepOff(ask, bot.id, order)));

const tellSeen = createSeen(ask, bot.id);
watch(
  () => [bot.unseenAnswer?.atMilliseconds, isWatched.value, conversation.value?.entries] as const,
  () => {
    const answer = bot.unseenAnswer;
    if (answer && !isWatched.value) firstNew.value ??= answer.entry;
    void tellSeen(answer, { isLooking: isWatched.value, hasEntry: (id) => conversation.value?.entries.some((entry) => entry.id === id) ?? false });
  },
  { immediate: true },
);

const timer = setInterval(() => {
  if (isWatched.value) void model.poll();
}, millisecondsBetweenReads);
onUnmounted(() => {
  boxSize.disconnect();
  areaSize.disconnect();
  clearInterval(timer);
  clearTimeout(looking);
  awayFromEnd.delete(bot.id);
  document.removeEventListener("visibilitychange", see);
});

const reply = ({ message, from, text }: { readonly message: number | null; readonly from: string; readonly text: string }) => message !== null && replyInConversation(bot.id, { message, from, text });
const afterModel = () => (document.getElementById("model-of-bot") ?? letter.value)?.focus();
const openQuote = (quote: ShownQuote) => emit("openQuote", bot.id, quote);
const openOther = (other: Other) => emit("openOther", other);
const openCard = (card: Pick<CardLabel, "project" | "number">) => emit("openCard", card);
</script>

<template>
  <section v-if="conversation" class="conversation" aria-label="Conversation" :class="{ ofChalk: lookOfBot.color === 'chalk', isDropping: isOver && !isKept }" v-on="isKept ? {} : drops" :style="{ '--bot': cssColorOf(lookOfBot.color) }">
    <div ref="area" class="entries" tabindex="0" :data-files-of="bot.id" role="log" aria-live="off" :aria-label="`Conversation of ${bot.name}`" @scroll.passive="scrolled" @keydown="pressed" @toggle.capture="toggled">
      <div class="talkCover">
        <div class="talk">
          <OldChoice v-if="isChoosing" :bot="bot" :face="row.face" :model="old" :waiting="parted.waiting.length" :reason="bot.state.kind === 'off' && bot.state.reason === 'conversation not opened' ? botText(bot, null).reason : null" :is-locked="!isConnected || (!isOff && isWorking)" :now="noon" :above="stoppedBy?.order ?? null" @started="started">
            <ProblemBox v-if="isOff && stoppedBy" :bot="bot" :rows="rows" :are-agents-live="areAgentsLive" :about-limit="null" :is-connected="isConnected" :now="now" is-choosing @keep-off="keepItOff" />
          </OldChoice>
          <template v-else>
            <button v-if="hasUndrawn || conversation.older !== null" type="button" class="link atStart" @click="showEarlier">Show what came before</button>
            <p v-if="conversation.failed === 'older'" class="problem atStart" role="alert">{{ notReadText }} <button type="button" class="link" @click="model.readOlder()">Try again</button></p>
            <p v-if="conversation.startedAgain" class="notice">The conversation was replaced or cut. This is what it has now.</p>
            <div v-if="isReadingFolder || (!conversation.isLoaded && !tryAgain)" class="bones"><p class="hidden" role="status">{{ isReadingFolder ? "Reading the conversations in its folder…" : (isLooking ? "" : empty) }}</p><span /><span /><span /></div>
            <div v-else-if="isReady" class="blank"><p v-if="isKept" class="title">No messages</p><p v-else class="title">{{ row.state === "Stopped" ? `${bot.name} is ready` : "No messages yet" }}</p><p v-if="!isKept">Say what you want done.</p></div>
            <p v-else-if="empty && conversation.isLoaded" class="empty">{{ empty }}</p>
            <ConversationEntries :prefix="ownPrefix" :bot="bot.id" :bot-name="bot.name" :bots="bots" :rows="drawn.rows" :found="found" :noon="noon" :open-waits="openWaits" :can-write="!isKept" :prefixes="prefixes" :labels="labels" @open-card="openCard" @open-quote="openQuote" @open-other="openOther" @reply="reply" />
            <p v-if="unlessRefused(conversation.problem)" class="problem" role="alert">{{ conversation.problem }}</p>
            <div v-if="isMissing && chosen.saved" class="notice" role="status">
              <p>This message isn't in the conversation anymore. This is the text that the app saved:</p>
              <p class="text savedText">{{ chosen.saved.text }}</p>
              <p v-if="chosen.saved.note" class="details">{{ chosen.saved.note }}</p>
            </div>
            <p v-else-if="isMissing" class="notice" role="status">This message isn't in this conversation.</p>
            <button v-if="isAway" type="button" class="link atStart" @click="showLater">Show what came after</button>
            <p v-if="conversation.failed === 'newer'" class="problem atStart" role="alert">{{ notReadText }} <button type="button" class="link" @click="showLater">Try again</button></p>
          </template>
          <template v-if="!isAway || isChoosing">
            <ProblemBox v-if="!isKept && (!isChoosing || !isOff) && !(isReadingFolder && stoppedBy)" :bot="bot" :rows="rows" :are-agents-live="areAgentsLive && !row.limit" :about-limit="row.aboutLimit ?? null" :is-connected="isConnected" :now="now" @open-terminal="(own) => emit('openTerminal', own)" @turn-on="fromBox(turnOn)" @keep-off="keepItOff" />
            <PermissionBox ref="permission" :bot="bot" :now="now" :last-message-at="lastMessageAt" :is-connected="isConnected" :has-terminal="ownRow !== null" :ask="ask" @open-terminal="ownRow && emit('openTerminal', ownRow)" @to-field="letter?.focus()" />
            <QuestionBox ref="question" :bot="bot" :now="now" :is-connected="isConnected" :has-terminal="ownRow !== null" :answered-at="answeredAt" :last-message-at="lastMessageAt" :closing="closing" @open-terminal="ownRow && emit('openTerminal', ownRow)" @to-field="letter?.focus()" @to-message="(text) => (wantedText = { bot: bot.id, text })" @shown="questionShown" />
            <ModelLine :bot="bot" :model="bot.model" :row="agent" :now="now" :ask="ask" is-only-urgent @ended="afterModel" />
            <p class="hidden" role="status">{{ saidEntered }}</p>
            <WaitingMessages v-if="queue" :sends-during-work="sendsDuringWork" :prefix="ownPrefix" :queue="queue" :terminal="rows.find(({ address }) => address === queue?.box?.address) ?? null" :found="foundWaiting" :open-waits="openWaits" :bots="bots" :prefixes="prefixes" :labels="labels" :waiting="parted.waiting" :bot="bot" :now="noon" :is-connected="isConnected" :is-paused="team.queue.pause !== null" :ask="ask" @open-card="openCard" @open-other="openOther" @open-terminal="(own) => emit('openTerminal', own)" @reveal="showHeld" />
          </template>
        </div>
      </div>
    </div>
    <div class="foot">
      <button v-if="isAway && !isChoosing" type="button" class="newBelow toNewest" @click="showNewest"><template v-if="needsUser"><span>{{ bot.name }}</span>&nbsp;needs you: show it</template><template v-else>Show the newest messages</template></button>
      <EndButton v-else :is-far="isFar && !isChoosing" :has-new-below="hasNewBelow" @to-end="toEnd" @to-field="focusEnd" />
      <p class="looking details" role="status">{{ isLooking ? "Looking for this message…" : "" }}</p>
      <p v-if="tryAgain" class="problem" role="alert">{{ notReadText }} <button type="button" class="link" @click="tryAgain">Try again</button></p>
      <p v-if="!isChoosing && old.problem.value" class="problem" role="alert">{{ old.problem.value.text }}<template v-if="old.problem.value.isFolderMissing">{{ " " }}<button type="button" class="link" @click="folderChanges.ask(bot.id, true)">Change folder…</button></template></p>
      <div v-if="isKept" ref="keptBox" class="keptBot">
        <p>{{ sinceText(bot.name, bot.archivedAtMilliseconds!, noon) }}</p>
        <BringBack :bot="bot.id" :name="bot.name" :is-connected="isConnected" />
        <p v-if="notBack.get(bot.id)" class="problem" role="alert">{{ notBack.get(bot.id) }}</p>
      </div>
      <StandLine v-if="!isKept" :bot="bot" :stand="stand" :mark="row.mark === 'new' ? null : row.mark" :face="row.face" :again="again" :is-whole="isChoosing && (isOff || (areAgentsLive && isWorking))" :ask="ask" :is-connected="isConnected" :has-terminal="ownRow !== null" :last-stop="isAway ? null : lastStopOf(known)" @again="chooseAgain" @turn-on="turnOn" @show-work="emit('showWork')" @show-reminders="emit('showReminders')" @open-terminal="ownRow && emit('openTerminal', ownRow)" @to-field="letter?.focus()" />
      <LetterForm v-if="!isKept" ref="letter" :key="team.id" :team="team.id" :bot="bot" :project="project" :ask="ask" :is-connected="isConnected" @sends="model.isAway() && showEnd()" />
    </div>
  </section>
</template>
