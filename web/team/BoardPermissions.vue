<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, useId, watch } from "vue";
import type { BotPermissionsAnswer, StarterChangedAnswer } from "../../contract/board.ts";
import type { BotView } from "../../contract/team.ts";
import { lostText, starterPoints, startsLine, takenBackText, takenBackUnseenText } from "../board/permissions.ts";
import { recorderQuestion, recorderTakenBackText, recorderText } from "../board/recorded.ts";
import { boardRequests, type Sent } from "../board/requests.ts";
import type { Ask } from "../connection.ts";
import { lastOrderText, operatorQuestion, operatorTakenBackText, operatorText, ordersInForce } from "./bot-orders.ts";
import { organizerQuestion, organizerTakenBackText, organizerText } from "./changes.ts";
import ConfirmDialog from "./ConfirmDialog.vue";
import { modelChangerQuestion, modelChangerTakenBackText, modelChangerText } from "./model/texts.ts";

type Permission = "manager" | "starter" | "operator" | "organizer" | "modelChanger" | "recorder";

const { bot, bots, project, mark, isConnected, now, ask } = defineProps<{ readonly bot: BotView; readonly bots: readonly BotView[]; readonly project: string; readonly mark: string | null; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();


const id = useId();
const requests = boardRequests(ask);
const known = shallowRef<BotPermissionsAnswer | null>(null);
const hasFailed = ref(false);
const isSending = reactive({ manager: false, starter: false, operator: false, organizer: false, modelChanger: false, recorder: false });
const problems = reactive({ manager: "", starter: "", operator: "", organizer: "", modelChanger: "", recorder: "" });
const takenBack = reactive({ manager: "", starter: "", operator: "", organizer: "", modelChanger: "", recorder: "" });
const asked = ref<Permission | null>(null);
const boxes: Record<Permission, HTMLInputElement | null> = { manager: null, starter: null, operator: null, organizer: null, modelChanger: null, recorder: null };

const isLocked = computed(() => !isConnected || !known.value || bot.state.kind === "removing");
const line = computed(() => (known.value?.isStarter ? startsLine(known.value.starts) : null));
const question = computed(() => {
  if (asked.value === "manager") return { title: `Let ${bot.name} manage the board?`, text: "It will be able to approve the ideas of other bots, and to change any card of the project.", points: [] };
  if (!asked.value || !known.value) return null;
  if (asked.value === "operator") return operatorQuestion(bot.name, project);
  if (asked.value === "organizer") return organizerQuestion(bot.name, project);
  if (asked.value === "modelChanger") return modelChangerQuestion(bot.name, project);
  if (asked.value === "recorder") return recorderQuestion(bot.name, project);
  return { title: `Let ${bot.name} start cards?`, text: `It will be able to start approved cards of ${project} by itself. Each start spends tokens, and runs the Check that you confirmed.`, points: starterPoints(known.value.starts) };
});

const names = { manager: "isManager", starter: "isStarter", operator: "isOperator", organizer: "isOrganizer", modelChanger: "isModelChanger", recorder: "isRecorder" } as const;
const has = (permission: Permission): boolean => Boolean(known.value?.[names[permission]]);

// Only the newest reading counts, and who waits for an older one receives the newest.
let newest: Promise<void> = Promise.resolve();
let readings = 0;
function read(): Promise<void> {
  const reading = (readings += 1);
  newest = requests.permissions(bot.id).then((sent) => {
    if (reading !== readings) return newest;
    known.value = sent.kind === "done" ? sent.answer : null;
    hasFailed.value = sent.kind !== "done";
    return undefined;
  });
  return newest;
}

function said(permission: Permission, isWanted: boolean, sent: Sent<unknown>): void {
  if (!known.value) return;
  if (sent.kind === "refused") problems[permission] = sent.message;
  if (sent.kind !== "noAnswer") return;
  if (has(permission) !== isWanted) problems[permission] = lostText;
  else if (permission === "starter" && !isWanted) takenBack.starter = takenBackUnseenText(known.value.starts);
  else if (permission === "operator" && !isWanted) takenBack.operator = operatorTakenBackText(bot.id, bots);
  else if (permission === "organizer" && !isWanted) takenBack.organizer = organizerTakenBackText;
  else if (permission === "modelChanger" && !isWanted) takenBack.modelChanger = modelChangerTakenBackText;
  else if (permission === "recorder" && !isWanted) takenBack.recorder = recorderTakenBackText;
}

const setters = {
  manager: (isWanted: boolean) => requests.setManager(bot.project, bot.id, isWanted),
  starter: (isWanted: boolean) => requests.setStarter(bot.project, bot.id, isWanted),
  operator: (isWanted: boolean) => requests.setOperator(bot.project, bot.id, isWanted),
  organizer: (isWanted: boolean) => requests.setOrganizer(bot.project, bot.id, isWanted),
  modelChanger: (isWanted: boolean) => requests.setModelChanger(bot.project, bot.id, isWanted),
  recorder: (isWanted: boolean) => requests.setRecorder(bot.project, bot.id, isWanted),
};

function saidBack(permission: Permission, answer: StarterChangedAnswer | null): string {
  if (permission === "operator") return operatorTakenBackText(bot.id, bots);
  if (permission === "organizer") return organizerTakenBackText;
  if (permission === "modelChanger") return modelChangerTakenBackText;
  if (permission === "recorder") return recorderTakenBackText;
  return permission === "starter" && answer ? takenBackText(answer) : "";
}

async function change(permission: Permission, isWanted: boolean): Promise<void> {
  if (isSending[permission]) return;
  isSending[permission] = true;
  problems[permission] = "";
  takenBack[permission] = "";
  const sent = await setters[permission](isWanted);
  await read();
  if (!isWanted && sent.kind === "done") takenBack[permission] = saidBack(permission, sent.answer);
  said(permission, isWanted, sent);
  isSending[permission] = false;
  await nextTick();
  // A box that is disabled loses the focus.
  if (!document.activeElement || document.activeElement === document.body) boxes[permission]?.focus();
}

// The box shows what the server said, never what was only pressed.
function press(permission: Permission, event: Event): void {
  const box = event.target as HTMLInputElement;
  const isWanted = box.checked;
  box.checked = !isWanted;
  if (isWanted) asked.value = permission;
  else void change(permission, false);
}

function give(): void {
  const permission = asked.value;
  asked.value = null;
  if (permission) void change(permission, true);
}

watch(() => [mark, isConnected, ordersInForce(bot.id, bots)] as const, () => { if (isConnected) void read(); }, { immediate: true });
</script>

<template>
  <h3 :id="`${id}-title`">What it can do</h3>
  <div class="part boardPermissions" role="group" :aria-labelledby="`${id}-title`">
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.manager = element as HTMLInputElement | null)" type="checkbox" :checked="has('manager')" :indeterminate="!known" :disabled="isLocked || isSending.manager" @change="press('manager', $event)" />
        Manage the board
      </label>
      <p v-if="problems.manager" class="problem" role="alert">{{ problems.manager }}</p>
    </div>
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.starter = element as HTMLInputElement | null)" type="checkbox" :checked="has('starter')" :indeterminate="!known" :disabled="isLocked || isSending.starter" :aria-describedby="known ? `${id}-starts` : undefined" @change="press('starter', $event)" />
        Start cards
      </label>
      <div v-if="known" :id="`${id}-starts`">
        <p v-if="line" :class="{ details: !line.isFull }">{{ line.text }}</p>
        <p v-else class="details">It can't start a card by itself.</p>
      </div>
      <p v-if="problems.starter" class="problem" role="alert">{{ problems.starter }}</p>
      <div role="status"><p v-if="takenBack.starter && known && !known.isStarter">{{ takenBack.starter }}</p></div>
    </div>
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.recorder = element as HTMLInputElement | null)" type="checkbox" :checked="has('recorder')" :indeterminate="!known" :disabled="isLocked || isSending.recorder" :aria-describedby="known ? `${id}-recorder` : undefined" @change="press('recorder', $event)" />
        Record your approvals
      </label>
      <div v-if="known" :id="`${id}-recorder`">
        <p class="details">{{ recorderText(known.isRecorder) }}</p>
      </div>
      <p v-if="problems.recorder" class="problem" role="alert">{{ problems.recorder }}</p>
      <div role="status"><p v-if="takenBack.recorder && known && !known.isRecorder">{{ takenBack.recorder }}</p></div>
    </div>
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.operator = element as HTMLInputElement | null)" type="checkbox" :checked="has('operator')" :indeterminate="!known" :disabled="isLocked || isSending.operator" :aria-describedby="known ? `${id}-operator` : undefined" @change="press('operator', $event)" />
        Turn other bots on and off
      </label>
      <div v-if="known" :id="`${id}-operator`">
        <p class="details">{{ operatorText(known.isOperator, project) }}</p>
        <p v-if="known.isOperator && known.lastOrder" class="details">{{ lastOrderText(known.lastOrder, now) }}</p>
      </div>
      <p v-if="problems.operator" class="problem" role="alert">{{ problems.operator }}</p>
      <div role="status"><p v-if="takenBack.operator && known && !known.isOperator">{{ takenBack.operator }}</p></div>
    </div>
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.modelChanger = element as HTMLInputElement | null)" type="checkbox" :checked="has('modelChanger')" :indeterminate="!known" :disabled="isLocked || isSending.modelChanger" :aria-describedby="known ? `${id}-model` : undefined" @change="press('modelChanger', $event)" />
        Change the model of other bots
      </label>
      <div v-if="known" :id="`${id}-model`">
        <p class="details">{{ modelChangerText(known.isModelChanger, project) }}</p>
      </div>
      <p v-if="problems.modelChanger" class="problem" role="alert">{{ problems.modelChanger }}</p>
      <div role="status"><p v-if="takenBack.modelChanger && known && !known.isModelChanger">{{ takenBack.modelChanger }}</p></div>
    </div>
    <div>
      <label class="check">
        <input :ref="(element) => (boxes.organizer = element as HTMLInputElement | null)" type="checkbox" :checked="has('organizer')" :indeterminate="!known" :disabled="isLocked || isSending.organizer" :aria-describedby="known ? `${id}-organizer` : undefined" @change="press('organizer', $event)" />
        Organize the team
      </label>
      <div v-if="known" :id="`${id}-organizer`">
        <p class="details">{{ organizerText(known.isOrganizer, project) }}</p>
      </div>
      <p v-if="problems.organizer" class="problem" role="alert">{{ problems.organizer }}</p>
      <div role="status"><p v-if="takenBack.organizer && known && !known.isOrganizer">{{ takenBack.organizer }}</p></div>
    </div>
    <p v-if="hasFailed" class="problem" role="alert">It isn't known what {{ bot.name }} can do. <button type="button" class="link" :disabled="!isConnected" @click="read">Try again</button></p>
  </div>
  <!-- The styles of the profile never reach the dialog. -->
  <Teleport to="body">
    <ConfirmDialog v-if="question" :key="asked ?? ''" :title="question.title" :warning="null" :text="question.text" :points="question.points" action="Give" :refusal="null" :is-sending="false" @confirm="give" @close="asked = null" />
  </Teleport>
</template>
