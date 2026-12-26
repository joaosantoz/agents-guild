<script setup lang="ts">
import { computed, nextTick, onBeforeUpdate, onUnmounted, onUpdated, ref, useTemplateRef } from "vue";
import type { CardLabel, WaitedCardView } from "../../contract/board.ts";
import type { QueueView } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import CameBack from "../CameBack.vue";
import type { CardOthers as Others } from "./card-others.ts";
import CardOthers from "./CardOthers.vue";
import type { Ask } from "../connection.ts";
import { showConversationOf } from "../conversation/chosen.ts";
import FormattedText from "../formatted/FormattedText.vue";
import LimitActions from "../limits/LimitActions.vue";
import { holdOf, limitedCard } from "../limits/text.ts";
import { lastChoice } from "../last-choice.ts";
import { needsChoice } from "../old/text.ts";
import { asksText } from "../questions/text.ts";
import { changeBot } from "../team/requests.ts";
import WorkList from "../team/WorkList.vue";
import type { BoardModel, Opened } from "./model.ts";
import CheckResult from "./CheckResult.vue";
import { checkText, nextCheck } from "./check-text.ts";
import CommandBox from "./CommandBox.vue";
import { changeAnchor, type Names } from "./text.ts";
import { nextStartTexts } from "./wait-list.ts";
import { startsLaterText, waitText, withoutText } from "./wait-text.ts";
import { startedByText } from "./permissions.ts";
import WaitedCards from "./WaitedCards.vue";
import { canCancel, changeBotText, isCheckPending, isCheckRunning, newCommentsText, nextCommand, obstacleOf, openWork, questionOf, startNotes, statusOfCard, stepOf } from "./work.ts";

const { others, model, card, prefix, botName, bots, queue, isConnected, ask, prefixes, labels } = defineProps<{ readonly others: Others; readonly model: BoardModel; readonly card: Opened; readonly prefix: string; readonly botName: Names; readonly bots: readonly BotView[]; readonly queue: QueueView; readonly isConnected: boolean; readonly ask: Ask; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ chooseBot: []; showCheck: []; openCard: [label: CardLabel] }>();

const section = useTemplateRef("section");
const title = useTemplateRef("title");
const answerField = useTemplateRef("answerField");
const missingField = useTemplateRef("missingField");
const sendBackButton = useTemplateRef("sendBackButton");
const sendButton = useTemplateRef("sendButton");
const isTurningOn = ref(false);
const turnOnProblem = ref("");
const isEmptied = ref(false);
const isSayingAnswered = ref(false);

const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => clearInterval(clock));

const bot = computed(() => bots.find(({ id }) => id === card.card.bot) ?? null);
const open = computed(() => openWork(card.work));
const question = computed(() => questionOf(card.work));
const delivery = computed(() => queue.bots.flatMap(({ deliveries }) => deliveries).find(({ id }) => id === open.value?.delivery) ?? null);
const limitedBot = computed(() => bots.find(({ id }) => id === open.value?.bot.id) ?? null);
const limited = computed(() => (!question.value && delivery.value && limitedBot.value ? limitedCard(delivery.value, limitedBot.value.name, now.value, holdOf(queue.pause !== null, limitedBot.value)) : null));
const asker = computed(() => (limitedBot.value?.questions.open ? limitedBot.value : null));
const waitsBecause = computed(() => {
  const work = open.value;
  if (work?.kind !== "waitsForBot" && work?.kind !== "answerWaits") return null;
  return delivery.value?.waitsBecause ?? null;
});
const status = computed(() => statusOfCard(card.work, waitsBecause.value, now.value, limited.value, queue.pause !== null));
const check = computed(() => waitText({ ...card, nowMilliseconds: now.value }, prefix) ?? checkText(card.work, now.value));
const main = computed(() => status.value ?? (check.value && { text: check.value.title, tone: check.value.tone, time: check.value.time }));
const starter = computed(() => card.work && startedByText(card.work));
const step = computed(() => stepOf(card.card, card.work));
const obstacle = computed(() => (step.value ? obstacleOf(card.card, bot.value, card.work) : null));
const saved = computed(() => nextCheck(card.check));
const isUnconfirmed = computed(() => step.value !== null && !obstacle.value && saved.value.kind === "notConfirmed");
const canRunCheck = computed(() => isCheckPending(card.work) && saved.value.kind === "ready");
const isRunFirst = computed(() => canRunCheck.value && card.work?.kind !== "checkFailed");
const command = computed(() => (nextStep.value || canRunCheck.value ? nextCommand(saved.value, card.work, bot.value?.name ?? "") : null));
const nextStep = computed(() => (obstacle.value || saved.value.kind === "notRead" || saved.value.kind === "notConfirmed" || (step.value === "Send back" && !card.isSendingBack) ? null : step.value));
const before = computed(() => (nextStep.value && bot.value ? startNotes(card.card, nextStep.value, bot.value.name, card.work) : null));
const receives = computed(() => (before.value && bot.value ? (startsLaterText(card.waitsFor, prefix, bot.value.name, nextStep.value ?? "Start") ?? before.value.first) : null));
const newComments = computed(() => model.newComments());
const needsReading = computed(() => model.needsReading());
const heldBy = computed(() => model.startHeldBy());
const isUnread = computed(() => needsReading.value || newComments.value.length > 0);
const isLocked = computed(() => card.isSending || card.isGone);
const canTalk = computed(() => typeof card.work?.delivery === "number" && !card.work.bot.isRemoved && card.work.kind !== "waitsForBot" && open.value?.kind !== "notConfirmed");
const offBot = computed(() => {
  if (obstacle.value) return obstacle.value.canTurnOn ? bot.value : null;
  const needsBot = question.value || open.value?.kind === "waitsForBot" || open.value?.kind === "answerWaits";
  return needsBot && bot.value?.state.kind === "off" ? bot.value : null;
});
const isWaiting = computed(() => card.work?.kind === "waitsForCards" || card.work?.kind === "waitedCardRemoved");
const removedCards = computed<readonly WaitedCardView[]>(() => (card.work?.kind === "waitedCardRemoved" ? card.waitsFor.filter(({ state }) => state === "removed") : []));
const nextStarts = computed(() => (isWaiting.value ? nextStartTexts(card.waitsFor.filter(({ state }) => state === "toConfirm"), card.number, prefix) : []));
const hasAnswer = computed(() => Boolean(question.value || card.answer.text || isEmptied.value));
const answerNote = computed(() => {
  const name = card.work?.bot.name ?? "The bot";
  if (!question.value) return card.answer.text ? `${name} no longer waits for an answer, so this wasn't sent. Copy what you need, and then clear it.` : "";
  if (question.value.hasNewerResult) return `You can't answer now: ${name} sent a newer result, and it appears here when this turn ends.`;
  return card.answer.text && card.answer.question !== question.value.key ? "You wrote this for the earlier question." : "";
});

function writeAnswer(event: Event): void {
  const { value } = event.target as HTMLTextAreaElement;
  isEmptied.value = value === "";
  model.writeAnswer(value);
}

function clearAnswer(): void {
  isEmptied.value = false;
  model.writeAnswer("");
}

function clearMissing(): void {
  model.writeMissing("");
  missingField.value?.focus();
}

function sendAnswer(): void {
  if (!card.answer.text.trim()) answerField.value?.focus();
  else if (!offBot.value) void model.answerRun();
}

async function sayAnswered(): Promise<void> {
  if (isSayingAnswered.value) return;
  isSayingAnswered.value = true;
  await model.alreadyAnswered();
  isSayingAnswered.value = false;
}

function start(): void {
  if (nextStep.value === "Send back" && !card.missing.trim()) missingField.value?.focus();
  else if (nextStep.value) void model.start(nextStep.value);
}

async function sendBack(isSendingBack: boolean): Promise<void> {
  model.sendBack(isSendingBack);
  await nextTick();
  (isSendingBack ? missingField : sendBackButton).value?.focus();
}

function showComment(): void {
  const [first] = newComments.value;
  const line = first && document.getElementById(changeAnchor(first.source, first.id));
  line?.scrollIntoView({ block: "center" });
  line?.focus({ preventScroll: true });
}

function talk(): void {
  const { work } = card;
  if (typeof work?.delivery !== "number") return;
  model.close();
  showConversationOf(work.bot.id, { target: { delivery: work.delivery, what: "message" } });
}

function answerBot(id: number): void {
  model.close();
  showConversationOf(id, { isToWrite: true, isToAnswer: true });
}

async function turnOn(): Promise<void> {
  const wanted = offBot.value;
  if (!wanted || isTurningOn.value) return;
  const isLast = lastChoice.hold();
  isTurningOn.value = true;
  const sent = await changeBot(ask, wanted.id, "start");
  turnOnProblem.value = sent.kind === "refused" ? sent.refusal.message : "";
  isTurningOn.value = false;
  if (sent.kind !== "refused" || !needsChoice(sent.refusal.code, wanted) || !isLast()) return;
  model.close();
  showConversationOf(wanted.id);
}

// When the state changes, a field in use stays where it is on the screen, and the focus of a button that left goes to the title.
const isLost = () => !document.activeElement || document.activeElement === document.body || document.activeElement.matches("dialog");
const isSending = computed(() => card.isSending || isTurningOn.value);
let held: HTMLElement | null = null;
let field: { readonly element: Element; readonly top: number } | null = null;
let wasSending = false;

onBeforeUpdate(() => {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && section.value?.contains(focused)) held = focused;
  else if (!wasSending || !isLost()) held = null;
  field = focused?.matches("textarea, input, select") && section.value?.closest("dialog")?.contains(focused) ? { element: focused, top: focused.getBoundingClientRect().top } : null;
});

onUpdated(() => {
  if (field?.element.isConnected) section.value?.closest("dialog")?.scrollBy({ top: field.element.getBoundingClientRect().top - field.top, behavior: "instant" });
  wasSending = isSending.value;
  if (!held || wasSending || (!isLost() && document.activeElement !== held)) return;
  if (held.isConnected && !held.matches(":disabled")) return held.focus({ preventScroll: true });
  if (held === sendButton.value && answerField.value) return answerField.value.focus();
  title.value?.focus();
});
</script>

<template>
  <section v-if="main || step || hasAnswer" ref="section" class="work" :data-files-of="card.work?.bot.id" aria-labelledby="work-title">
    <h3 id="work-title" ref="title" tabindex="-1">Work</h3>
    <p class="situation"><span role="status" :class="main?.tone">{{ main?.text }}</span> <span v-if="main?.time" class="details">{{ main.time }}</span></p>
    <p v-if="status?.beforeSaid" class="details">{{ status.beforeSaid }}</p>
    <div v-if="status?.said" class="said" tabindex="0" role="group" :aria-label="`Text of ${card.work?.bot.name}`">
      <FormattedText v-if="status.isFromBot" :text="status.said" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
      <p v-else class="text">{{ status.said }}</p>
    </div>
    <p v-if="asker" class="situation"><span class="needsYou">{{ asksText(asker.name) }}</span> <button type="button" class="link" @click="answerBot(asker.id)">Answer</button></p>
    <WorkList v-if="status?.works.length" :lines="status.works" />
    <p v-for="note in status?.notes" :key="note" class="details">{{ note }}</p>
    <p v-if="starter" class="details">{{ starter }}</p>
    <CheckResult v-if="check" :shown="check" :bot="card.work?.bot.name ?? ''" :has-title="status !== null" :prefixes="prefixes" :labels="labels" @open-card="(label) => emit('openCard', label)" />

    <template v-if="isWaiting">
      <WaitedCards :cards="card.waitsFor" :project="model.project.value ?? 0" :prefix="prefix" :bot-name="botName" :is-locked="isLocked" :note="nextStarts.length ? 'work-next' : undefined" @open="(label) => emit('openCard', label)" @confirm="(waited) => model.confirmDone(waited)" />
      <div v-if="nextStarts.length" id="work-next">
        <p v-for="text in nextStarts" :key="text" class="details">{{ text }}</p>
      </div>
    </template>
    <template v-if="obstacle">
      <p class="situation">{{ obstacle.text }}</p>
      <p class="details">{{ obstacle.note }}</p>
    </template>
    <template v-if="before">
      <label v-if="nextStep === 'Send back'">
        What is missing
        <textarea ref="missingField" :value="card.missing" :disabled="isLocked" rows="3" aria-describedby="work-missing" @input="model.writeMissing(($event.target as HTMLTextAreaElement).value)"></textarea>
      </label>
      <CameBack v-if="nextStep === 'Send back' && card.cameBack.includes('missing')" :at="card.writtenAt.missing ?? 0" :now="card.nowMilliseconds" is-answer can-discard @discard="clearMissing" />
      <CardOthers v-if="nextStep === 'Send back'" field="missing" :others="others" :now="card.nowMilliseconds" @discarded="missingField?.focus()" />
      <p v-if="nextStep === 'Send back'" id="work-missing" class="details">{{ bot?.name }} receives this with the card and its result.</p>
      <p v-if="receives" :class="nextStep === 'Start' ? 'receives' : 'details'">{{ receives }}</p>
      <p v-if="before.warning" class="problem">{{ before.warning }}</p>
      <p v-for="note in before.notes" :key="note" class="details">{{ note }}</p>
      <p v-if="needsReading" class="problem">The text changed while the card was open. <button type="button" @click="model.markRead()">I read it</button></p>
      <p v-if="newComments.length" class="problem">
        {{ newCommentsText(newComments.length) }}
        <button type="button" @click="showComment">Show it</button>
        <button type="button" @click="model.markCommentsRead()">I read it</button>
      </p>
      <p v-if="heldBy" id="work-held" class="details">{{ heldBy }}</p>
    </template>
    <template v-if="isUnconfirmed">
      <p class="situation error">The Check of this card isn't confirmed.</p>
      <p class="details">Confirm it or remove it below, and then start the card.</p>
    </template>
    <template v-if="command">
      <p class="nextCommand">{{ command.text }}</p>
      <CommandBox :text="command.command" label="Command that runs next" />
      <p class="details">{{ command.place }}</p>
    </template>
    <p v-if="turnOnProblem" class="problem" role="alert">{{ turnOnProblem }}</p>

    <LimitActions v-if="limited && delivery && limitedBot" :delivery="delivery" :bot="limitedBot" :is-connected="isConnected" :is-paused="queue.pause !== null" :ask="ask">
      <button v-if="offBot" type="button" :disabled="isTurningOn" @click="turnOn">Turn on {{ offBot.name }}</button>
      <button v-if="canTalk" type="button" @click="talk">Conversation</button>
    </LimitActions>
    <div v-else-if="!question" class="actions">
      <button v-if="isUnconfirmed" type="button" class="main" @click="emit('showCheck')">Go to the Check</button>
      <button v-if="isRunFirst" type="button" class="main" :disabled="isLocked" @click="model.runCheck()">Run the Check again</button>
      <button v-if="nextStep && !isUnread" type="button" :class="{ main: !isRunFirst }" :disabled="isLocked || heldBy !== null" :aria-describedby="heldBy ? 'work-held' : undefined" @click="start">{{ nextStep }}</button>
      <button v-if="canRunCheck && !isRunFirst" type="button" :disabled="isLocked" @click="model.runCheck()">Run the Check again</button>
      <button v-if="step === 'Send back' && !obstacle && !card.isSendingBack && (saved.kind === 'none' || saved.kind === 'ready')" ref="sendBackButton" type="button" :disabled="isLocked" @click="sendBack(true)">Send back…</button>
      <button v-if="nextStep === 'Send back'" type="button" :disabled="isLocked" @click="sendBack(false)">Cancel</button>
      <button v-for="removed in removedCards" :key="removed.number" type="button" :class="{ main: removedCards.length === 1 }" :disabled="isLocked" @click="model.removeWait(removed.number)">{{ withoutText(removed, removedCards.length, prefix) }}</button>
      <button v-if="canCancel(card.work)" type="button" :disabled="isLocked" @click="model.cancelRun()">Cancel</button>
      <button v-if="card.work && isCheckRunning(card.work)" type="button" :disabled="isLocked" @click="model.stopCheck(card.work.run)">Stop the Check</button>
      <button v-if="offBot" type="button" :disabled="isTurningOn" @click="turnOn">Turn on {{ offBot.name }}</button>
      <button v-if="obstacle && changeBotText(card.work) === null" type="button" @click="emit('chooseBot')">Choose a bot</button>
      <button v-if="canTalk && nextStep !== 'Send back'" type="button" @click="talk">Conversation</button>
    </div>
    <template v-if="hasAnswer">
      <p v-if="question && !offBot" id="work-already" class="details">If you answered in the conversation, you don't need to write it again.</p>
      <label>
        Your answer
        <textarea id="work-answer" ref="answerField" :value="card.answer.text" :disabled="isLocked" rows="3" @input="writeAnswer" @blur="isEmptied = false" @keydown.meta.enter.prevent="sendAnswer" @keydown.ctrl.enter.prevent="sendAnswer"></textarea>
      </label>
      <CameBack v-if="card.cameBack.includes('answer')" :at="card.writtenAt.answer ?? 0" :now="card.nowMilliseconds" is-answer can-discard @discard="clearAnswer" />
      <CardOthers field="answer" :others="others" :now="card.nowMilliseconds" @discarded="answerField?.focus()" />
      <p id="work-answer-note" class="details" role="status">{{ answerNote }}</p>
      <p v-if="question && offBot" class="details">Turn it on to send your answer.</p>
      <div class="actions">
        <template v-if="question">
          <button v-if="offBot" type="button" :disabled="isTurningOn" @click="turnOn">Turn on {{ offBot.name }}</button>
          <button v-else ref="sendButton" type="button" class="main" :disabled="isLocked || question.hasNewerResult" aria-describedby="work-answer-note" @click="sendAnswer">Send answer</button>
          <button v-if="!offBot" type="button" :disabled="isLocked || question.hasNewerResult" aria-describedby="work-already" @click="sayAnswered">{{ isSayingAnswered ? "Sending…" : "I already answered" }}</button>
          <button v-if="canTalk" type="button" @click="talk">Conversation</button>
        </template>
        <button v-else-if="card.answer.text" type="button" @click="clearAnswer">Clear</button>
      </div>
    </template>
  </section>
</template>
