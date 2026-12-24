<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import type { BotView, LeftOverTerminal, TeamState, TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import BotForm from "./BotForm.vue";
import BotRow from "./BotRow.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import DetailsDialog from "./DetailsDialog.vue";
import ProjectForm from "./ProjectForm.vue";
import { changeBot, closeLeftOver, type Refusal, type Sent } from "./requests.ts";
import { interruptionText } from "./text.ts";

type Question = { readonly kind: "turnOff" | "remove"; readonly bot: BotView } | { readonly kind: "close"; readonly terminal: LeftOverTerminal };

const { team, rows, areAgentsLive, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ open: [row: AgentRow] }>();

const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const form = ref<"project" | "bot" | null>(null);
const notice = ref<string | null>(null);
const edited = shallowRef<BotView | null>(null);
const question = shallowRef<Question | null>(null);
const sending = ref<string | null>(null);
const refused = shallowRef<{ readonly key: string; readonly refusal: Refusal } | null>(null);

const keyOf = (asked: Question) => (asked.kind === "close" ? `terminal ${asked.terminal.address}` : `bot ${asked.bot.id}`);
const refusalOf = (key: string) => (refused.value?.key === key ? refused.value.refusal : null);
const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const botsOf = (project: number) => known.value?.bots.filter((bot) => bot.project === project) ?? [];

const asked = computed(() => {
  const current = question.value;
  if (!current) return null;
  if (current.kind === "close") {
    const { address } = current.terminal;
    return { title: `Close the terminal ${address}?`, warning: interruptionText(rowAt(address), areAgentsLive), text: "This terminal belonged to a bot of the team, and no bot uses it now. The program in it ends.", action: "Close terminal" };
  }
  const { id, name } = current.bot;
  const address = known.value?.bots.find((bot) => bot.id === id)?.address ?? null;
  const warning = address === null ? null : interruptionText(rowAt(address), areAgentsLive);
  if (current.kind === "turnOff") return { title: `Turn off ${name}?`, warning, text: "Its terminal closes. The next time, it goes on with the same conversation.", action: "Turn off" };
  return { title: `Remove ${name}?`, warning, text: "It leaves the team and its terminal closes. Its folder and the files in it stay.", action: "Remove" };
});

async function send(key: string, request: () => Promise<Sent<null>>): Promise<void> {
  if (sending.value !== null) return;
  sending.value = key;
  refused.value = null;
  const sent = await request();
  sending.value = null;
  if (sent.kind === "refused") refused.value = { key, refusal: sent.refusal };
  if (sent.kind === "done") question.value = null;
}

function confirm(): void {
  const current = question.value;
  if (!current) return;
  void send(keyOf(current), () => (current.kind === "close" ? closeLeftOver(ask, current.terminal) : changeBot(ask, current.bot.id, current.kind === "turnOff" ? "stop" : "remove")));
}

function show(next: Question): void {
  refused.value = null;
  question.value = next;
}

function closeBotForm(next: string | null): void {
  form.value = null;
  notice.value = next;
}
</script>

<template>
  <section>
    <header>
      <h2>Team</h2>
      <div v-if="known" class="tools">
        <button v-if="form !== 'project'" type="button" @click="form = 'project'">New project</button>
        <button v-if="form !== 'bot' && known.projects.length" type="button" @click="form = 'bot'">New bot</button>
      </div>
    </header>
    <p v-if="team.kind === 'unavailable'" class="problem" role="alert">The app can't read the team now. {{ known ? "Below is the last known state." : "The rest of the page still works." }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }} <button type="button" class="link" @click="notice = null">Close</button></p>
    <template v-if="known">
      <ProjectForm v-if="form === 'project'" :ask="ask" @close="form = null" />
      <BotForm v-if="form === 'bot'" :projects="known.projects" :agents="known.agents" :ask="ask" @close="closeBotForm" />
      <p v-if="!known.projects.length" class="empty">Create a project, and then its bots.</p>
      <section v-for="project in known.projects" :key="project.id" class="project">
        <h3>{{ project.name }}</h3>
        <ul v-if="botsOf(project.id).length" class="list">
          <BotRow
            v-for="bot in botsOf(project.id)"
            :key="bot.id"
            :bot="bot"
            :rows="rows"
            :refusal="refusalOf(`bot ${bot.id}`)"
            :is-sending="sending !== null"
            @open="(row) => emit('open', row)"
            @turn-on="send(`bot ${bot.id}`, () => changeBot(ask, bot.id, 'start'))"
            @turn-off="show({ kind: 'turnOff', bot })"
            @edit="edited = bot"
            @remove="show({ kind: 'remove', bot })"
          />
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
    </template>
    <DetailsDialog v-if="edited" :key="edited.id" :bot="edited" :ask="ask" @close="edited = null" />
    <ConfirmDialog
      v-if="question && asked"
      :key="`${question.kind} ${keyOf(question)}`"
      :title="asked.title"
      :warning="asked.warning"
      :text="asked.text"
      :action="asked.action"
      :refusal="refusalOf(keyOf(question))?.message ?? null"
      :is-sending="sending !== null"
      @confirm="confirm"
      @close="question = null"
    />
  </section>
</template>
