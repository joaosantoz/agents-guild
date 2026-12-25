<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { ModelAndEffort } from "../../contract/model.ts";
import type { OpenDelivery } from "../../contract/queue.ts";
import type { RestoredLineView } from "../../contract/restores.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView, LeftOverTerminal, OldTerminalView, TeamState, TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { type AskedWork, askedWork } from "./background.ts";
import BotForm from "./BotForm.vue";
import BotQueue from "./BotQueue.vue";
import BotRow from "./BotRow.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import DetailsDialog from "./DetailsDialog.vue";
import ModelDialog from "./model/ModelDialog.vue";
import { wantedReply } from "../reply.ts";
import LetterForm from "./LetterForm.vue";
import ProjectForm from "./ProjectForm.vue";
import RestoredList from "./RestoredList.vue";
import { cancelText, deliveryText, giveUpText, goOnText, pauseText, sendAgainText } from "./queue-text.ts";
import { openTerminals, stillRefused, type Refused } from "./refused.ts";
import { cancelDelivery, changeBot, changePause, changeTry, closeLeftOver, closeOldTerminal, closeRestore, goOnAfterFailures, releasePair, sayBoxIsEmpty, sendAgainAfterWarning, sendRestored, type Sent } from "./requests.ts";
import { noticeText, restoreTitle, sendRestoredText, teamKey } from "./restored.ts";
import { botText, botWarning, interruptionText, oldTerminalQuestion } from "./text.ts";

type DeliveryQuestion = "cancel" | "sendAgain" | "giveUp";
type Question = { readonly kind: "turnOff" | "remove"; readonly bot: BotView } | { readonly kind: "close"; readonly terminal: LeftOverTerminal } | { readonly kind: "closeOld"; readonly bot: BotView; readonly terminal: OldTerminalView } | { readonly kind: DeliveryQuestion; readonly bot: BotView; readonly delivery: OpenDelivery } | { readonly kind: "sendRestored"; readonly line: RestoredLineView };

const { team, project: chosenProject, rooms, rows, areAgentsLive, now, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly rooms: readonly RoomView[]; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly now: number; readonly ask: Ask }>();
const emit = defineEmits<{ open: [row: AgentRow]; created: [project: number] }>();

const deliveryQuestions = {
  cancel: { title: (name: string) => `Cancel this message to ${name}?`, warning: cancelText, action: "Cancel message", request: cancelDelivery },
  sendAgain: { title: (name: string) => `Send this message to ${name} again?`, warning: sendAgainText, action: "Send again", request: sendAgainAfterWarning },
  giveUp: { title: (name: string) => `Give up this message to ${name}?`, warning: giveUpText, action: "Give up", request: (asking: Ask, delivery: number) => changeTry(asking, delivery, "give-up") },
} as const;

const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const isCreatingProject = ref(false);
const botForms = shallowRef<ReadonlySet<number>>(new Set());
const notices = shallowRef<ReadonlyMap<number, string>>(new Map());
const notice = computed(() => notices.value.get(chosenProject ?? 0));
const newBot = useTemplateRef("newBot");
const createdProject = ref<number | null>(null);
const edited = shallowRef<BotView | null>(null);
const question = shallowRef<Question | null>(null);
const askedModel = shallowRef<{ readonly bot: number; readonly wanted: ModelAndEffort | null } | null>(null);
const botRows = useTemplateRef("botRows");
const work = shallowRef<AskedWork | null>(null);
const letters = shallowRef<ReadonlyMap<number, boolean>>(new Map());
const openRestores = ref<ReadonlySet<number>>(new Set());
const copies = useTemplateRef("copies");
const sending = ref<string | null>(null);
const refused = shallowRef<Refused | null>(null);

const keyOf = (asked: Question) => {
  if (asked.kind === "close") return `terminal ${asked.terminal.address}`;
  if (asked.kind === "sendRestored") return `restored ${asked.line.delivery}`;
  if (asked.kind === "closeOld") return `old terminal ${asked.bot.id}`;
  return "delivery" in asked ? `delivery ${asked.delivery.id}` : `bot ${asked.bot.id}`;
};
const refusalOf = (key: string) => (refused.value?.key === key ? refused.value.refusal : null);
const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const queueOf = (bot: number) => known.value?.queue.bots.find((queue) => queue.bot === bot) ?? null;
const projects = computed(() => (known.value?.projects ?? []).map((project) => ({ ...project, rooms: rooms.filter((room) => room.project === project.id) })));
const botsOf = (project: number) => known.value?.bots.filter((bot) => bot.project === project) ?? [];

const modelOf = computed(() => {
  const bot = known.value?.bots.find(({ id }) => id === askedModel.value?.bot);
  return bot?.model && askedModel.value ? { bot, model: bot.model, wanted: askedModel.value.wanted, situation: botText(bot, rowAt(bot.address)) } : null;
});

function closeModel(): void {
  const closed = askedModel.value?.bot;
  askedModel.value = null;
  botRows.value?.find((row) => row?.bot === closed)?.focusModel();
}

const asked = computed(() => {
  const current = question.value;
  if (!current) return null;
  if (current.kind === "close") {
    const { address } = current.terminal;
    return { title: `Close the terminal ${address}?`, warning: interruptionText(rowAt(address), areAgentsLive), text: "This terminal belonged to a bot of the team, and no bot uses it now. The program in it ends.", action: "Close terminal" };
  }
  if (current.kind === "sendRestored") {
    const { line } = current;
    return { title: `Send this message to ${line.bot} again?`, warning: sendRestoredText(known.value?.bots.find(({ id }) => id === line.botId) ?? null), text: line.text, action: "Send again", back: "Keep it" };
  }
  if (current.kind === "closeOld") {
    const { address } = current.terminal;
    return { ...oldTerminalQuestion(known.value?.bots.find(({ id }) => id === current.bot.id) ?? current.bot, address), warning: interruptionText(rowAt(address), areAgentsLive) };
  }
  const { id, name } = current.bot;
  if ("delivery" in current) {
    const { title, warning, action } = deliveryQuestions[current.kind];
    const delivery = queueOf(id)?.deliveries.find((open) => open.id === current.delivery.id) ?? null;
    return { title: title(name), warning: warning(delivery), text: deliveryText(delivery ?? current.delivery, now).text, action, back: "Keep it" };
  }
  const warning = botWarning(known.value?.bots.find((bot) => bot.id === id) ?? current.bot, rows, areAgentsLive);
  if (current.kind === "turnOff") return { title: `Turn off ${name}?`, warning, text: "Its terminal closes. The next time, it goes on with the same conversation.", action: "Turn off" };
  return { title: `Remove ${name}?`, warning, text: "It leaves the team and its terminal closes. Its folder and the files in it stay.", action: "Remove" };
});

async function send(key: string, request: () => Promise<Sent<null>>): Promise<void> {
  if (sending.value !== null) return;
  sending.value = key;
  refused.value = null;
  const sent = await request();
  sending.value = null;
  if (sent.kind === "refused") refused.value = { key, refusal: sent.refusal, wasOpen: false };
  if (sent.kind === "done") question.value = null;
}

function confirm(): void {
  const current = question.value;
  if (!current) return;
  void send(keyOf(current), () => {
    if (current.kind === "close") return closeLeftOver(ask, current.terminal);
    if (current.kind === "closeOld") return closeOldTerminal(ask, current.bot.id, current.terminal);
    if (current.kind === "sendRestored") return sendRestored(ask, current.line.delivery);
    if ("delivery" in current) return deliveryQuestions[current.kind].request(ask, current.delivery.id);
    return changeBot(ask, current.bot.id, current.kind === "turnOff" ? "stop" : "remove");
  });
}

function show(next: Question): void {
  refused.value = null;
  question.value = next;
  // It stays as it was when the question opened, so the buttons never move under the mouse.
  work.value = next.kind === "turnOff" || next.kind === "remove" ? askedWork(next.bot, areAgentsLive, now) : null;
}

function showLetter(bot: number, isOpen: boolean): void {
  letters.value = new Map([...letters.value, [bot, isOpen]]);
}

watch(() => refused.value && stillRefused(refused.value, openTerminals(rows, known.value?.bots ?? []), areAgentsLive), (still) => {
  refused.value = still;
});

watch(wantedReply, (wanted) => {
  if (wanted) showLetter(wanted.bot, true);
});

function showRestore(id: number, isOpen: boolean): void {
  openRestores.value = new Set([...openRestores.value].filter((other) => other !== id).concat(isOpen ? id : []));
}

async function goToRestore(id: number): Promise<void> {
  showRestore(id, true);
  await nextTick();
  copies.value?.scrollIntoView();
}

function openBotForm(project: number): void {
  isCreatingProject.value = false;
  botForms.value = new Set([...botForms.value, project]);
}

function closeBotForm(project: number, next: string | null): void {
  botForms.value = new Set([...botForms.value].filter((id) => id !== project));
  showNotice(project, next);
}

function showNotice(project: number, next: string | null): void {
  notices.value = new Map([...[...notices.value].filter(([id]) => id !== project), ...(next === null ? [] : [[project, next] as const])]);
}

function created(project: number): void {
  isCreatingProject.value = false;
  createdProject.value = project;
  emit("created", project);
}

watch([createdProject, () => chosenProject], ([next, chosen]) => {
  if (next === null || next !== chosen) return;
  createdProject.value = null;
  newBot.value?.focus();
}, { flush: "post" });
</script>

<template>
  <section>
    <header>
      <h2>Team</h2>
      <div v-if="known" class="tools">
        <button v-if="!known.queue.pause && known.bots.length" type="button" :disabled="sending !== null" @click="send('pause', () => changePause(ask, 'pause'))">Pause messages</button>
        <button v-if="!isCreatingProject" type="button" @click="isCreatingProject = true">New project</button>
        <button v-if="chosenProject !== null && (isCreatingProject || !botForms.has(chosenProject))" ref="newBot" type="button" @click="openBotForm(chosenProject)">New bot</button>
      </div>
    </header>
    <p v-if="team.kind === 'unavailable'" class="problem" role="alert">The app can't read the team now. {{ known ? "Below is the last known state." : "The rest of the page still works." }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }} <button type="button" class="link" @click="showNotice(chosenProject ?? 0, null)">Close</button></p>
    <template v-if="known">
      <div v-if="known.queue.pause" class="notice pause">
        <p role="status">{{ pauseText(known.queue.pause, now) }}</p>
        <button type="button" :disabled="sending !== null" @click="send('pause', () => changePause(ask, 'go-on'))">{{ goOnText(known.queue.pause) }}</button>
      </div>
      <p v-if="refusalOf('pause')" class="problem" role="alert">{{ refusalOf("pause")?.message }}</p>
      <div v-for="restore in known.restores.filter(({ isSeen }) => !isSeen)" :key="restore.id" class="notice pause">
        <p role="status">{{ noticeText(restore, now) }}</p>
        <div class="actions">
          <button type="button" @click="goToRestore(restore.id)">See the messages</button>
          <button type="button" :disabled="sending !== null" :aria-label="`Close the notice of the copy ${restore.id}`" @click="send(`restore ${restore.id}`, () => closeRestore(ask, restore.id))">Close</button>
        </div>
        <p v-if="refusalOf(`restore ${restore.id}`)" class="problem" role="alert">{{ refusalOf(`restore ${restore.id}`)?.message }}</p>
      </div>
      <ProjectForm v-if="isCreatingProject" :ask="ask" @created="created" @close="isCreatingProject = false" />
      <BotForm v-for="one in known.projects.filter(({ id }) => botForms.has(id))" v-show="one.id === chosenProject && !isCreatingProject" :key="one.id" :project="one" :agents="known.agents" :ask="ask" @close="(next) => closeBotForm(one.id, next)" />
      <p v-if="!known.projects.length" class="empty">Create a project, and then its bots.</p>
      <section v-for="project in projects" v-show="project.id === chosenProject" :key="project.id" class="project">
        <h3>{{ project.name }}</h3>
        <ul v-if="botsOf(project.id).length" class="list">
          <BotRow
            v-for="bot in botsOf(project.id)"
            :key="bot.id"
            ref="botRows"
            :bot="bot"
            :now="now"
            :rows="rows"
            :ask="ask"
            :refusal="refusalOf(`bot ${bot.id}`)"
            :is-sending="sending !== null"
            @open="(row) => emit('open', row)"
            @turn-on="send(`bot ${bot.id}`, () => changeBot(ask, bot.id, 'start'))"
            @turn-off="show({ kind: 'turnOff', bot })"
            @close-old="bot.oldTerminal && show({ kind: 'closeOld', bot, terminal: bot.oldTerminal })"
            @write="showLetter(bot.id, true)"
            @edit="edited = bot"
            @model="(wanted) => (askedModel = { bot: bot.id, wanted })"
            @remove="show({ kind: 'remove', bot })"
          >
            <LetterForm v-if="letters.has(bot.id)" :key="known.id" :team="known.id" :bot="bot" :project="project" :ask="ask" :is-open="letters.get(bot.id) === true" @close="showLetter(bot.id, false)" />
            <BotQueue
              v-if="queueOf(bot.id)"
              :queue="queueOf(bot.id)!"
              :name="bot.name"
              :now="now"
              :refusal="refusalOf(`queue ${bot.id}`)"
              :is-sending="sending !== null"
              @ask="(kind, delivery) => show({ kind, bot, delivery })"
              @try-now="({ id }) => send(`queue ${bot.id}`, () => changeTry(ask, id, 'try-now'))"
              @empty-box="(box) => send(`queue ${bot.id}`, () => sayBoxIsEmpty(ask, bot.id, box))"
              @go-on="(stop) => send(`queue ${bot.id}`, () => goOnAfterFailures(ask, bot.id, stop.lastFailureAtMilliseconds))"
              @release="(pair) => send(`queue ${bot.id}`, () => releasePair(ask, bot.id, pair))"
            />
          </BotRow>
        </ul>
        <p v-else class="empty">No bots.</p>
      </section>
      <section v-if="known.leftOver.length" class="project">
        <h3>Terminals that no bot uses</h3>
        <ul class="list">
          <li v-for="terminal in known.leftOver" :key="`${terminal.address} ${terminal.createdAtMilliseconds}`" class="row">
            <div class="what">
              <p class="title">{{ rowAt(terminal.address)?.title ?? terminal.address }}</p>
              <p class="details">{{ terminal.address }}, opened by the app for a bot</p>
            </div>
            <button type="button" :disabled="sending !== null" :aria-label="`Close the terminal ${terminal.address}`" @click="show({ kind: 'close', terminal })">Close…</button>
          </li>
        </ul>
      </section>
      <section v-if="known.restores.length" ref="copies" class="project">
        <h3>Restored copies</h3>
        <details v-for="restore in known.restores" :key="restore.id" :open="openRestores.has(restore.id)" @toggle="({ currentTarget }) => showRestore(restore.id, (currentTarget as HTMLDetailsElement).open)">
          <summary>{{ restoreTitle(restore, now) }}</summary>
          <RestoredList v-if="openRestores.has(restore.id)" :restore="restore" :now="now" :ask="ask" :team-state="teamKey(known)" @send="(line) => show({ kind: 'sendRestored', line })" />
        </details>
      </section>
    </template>
    <ModelDialog v-if="modelOf" :key="modelOf.bot.id" :bot="modelOf.bot" :model="modelOf.model" :wanted="modelOf.wanted" :situation="modelOf.situation" :now="now" :ask="ask" @close="closeModel" />
    <DetailsDialog v-if="edited" :key="edited.id" :bot="edited" :ask="ask" @close="edited = null" />
    <ConfirmDialog
      v-if="question && asked"
      :key="`${question.kind} ${keyOf(question)}`"
      :title="asked.title"
      :warning="asked.warning"
      :work="work"
      :text="asked.text"
      :action="asked.action"
      :back="asked.back"
      :refusal="refusalOf(keyOf(question))?.message ?? null"
      :is-sending="sending !== null"
      @confirm="confirm"
      @close="question = null"
    />
  </section>
</template>
