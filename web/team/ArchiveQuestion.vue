<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { ignoreRepeat } from "../held-key.ts";
import { type ArchiveQuestion, cardsLine, ledBy, waitingLines } from "./archive.ts";
import { askedWork } from "./background.ts";
import { closeAtOnce } from "./close-at-once.ts";
import { botWarning } from "./text.ts";
import WorkList from "./WorkList.vue";

const { question, bot, bots, rows, areAgentsLive } = defineProps<{ readonly question: ArchiveQuestion; readonly bot: BotView; readonly bots: readonly BotView[]; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean }>();
const emit = defineEmits<{ confirm: []; close: []; openCard: [card: { readonly project: number; readonly number: number }] }>();

const dialog = useTemplateRef("dialog");
const button = useTemplateRef("button");
// They stay as they were when the question opened, so the buttons never move under the mouse.
const work = askedWork(bot, areAgentsLive, Date.now());
const warning = botWarning(bot, rows, areAgentsLive);
const wasOn = bot.state.kind !== "off";
const isAsking = computed(() => question.step === "asking");
const cards = computed(() => question.waiting && cardsLine(question.waiting));
const lines = computed(() => (question.waiting ? waitingLines(question.waiting, ledBy(bot.id, bots)) : []));
const action = computed(() => ({ asking: "Archive", turningOff: "Turning off…", archiving: "Archiving…" })[question.step]);
const titleOf = (key: string) => question.waiting?.cards.find((card) => card.key === key)?.title;

onMounted(() => dialog.value?.showModal());
// It gives the focus back also when it ends by itself.
onBeforeUnmount(() => dialog.value?.close());

function confirm(): void {
  if (!isAsking.value) return;
  // The words of each step are longer, and the button keeps its place.
  if (button.value) button.value.style.minWidth = `${button.value.offsetWidth}px`;
  emit("confirm");
}

function leave(): void {
  if (isAsking.value) closeAtOnce(dialog.value);
}

function open(key: string): void {
  if (!isAsking.value) return;
  leave();
  emit("openCard", { project: bot.project, number: Number(key.split("-").at(-1)) });
}
</script>

<template>
  <dialog ref="dialog" class="archiveQuestion" aria-labelledby="archive-title" @cancel.prevent="leave" @close="emit('close')">
    <h2 id="archive-title">Archive {{ bot.name }}?</h2>
    <template v-if="wasOn">
      <p>It turns off first.</p>
      <p v-if="warning" class="problem">{{ warning }}</p>
      <template v-if="work?.kind === 'list'">
        <p class="problem">It has work in the background, which may stop or go on without the bot:</p>
        <WorkList :lines="work.first" />
        <p v-if="work.more" class="details moreWorks">and {{ work.more }} more</p>
      </template>
    </template>
    <p>It leaves the list, the rooms and the team, and nothing starts it. Its conversation, cards and files stay, and you can bring it back.</p>
    <ul v-if="cards || lines.length">
      <li v-if="cards">
        {{ cards.before }}
        <template v-for="(key, at) in cards.keys" :key="key">{{ at === 0 ? "" : at === cards.keys.length - 1 && !cards.more ? " and " : ", " }}<button type="button" class="link" :title="titleOf(key)" @click="open(key)">{{ key }}</button></template>{{ cards.more ? ` and ${cards.more} more` : "" }}.
        {{ cards.after }}
      </li>
      <li v-for="line in lines" :key="line">{{ line }}</li>
    </ul>
    <p v-if="!question.waiting" class="details">It isn't known what waits for it.</p>
    <p v-if="wasOn && work?.kind === 'notKnown'" class="details">It isn't known if it has work in the background.</p>
    <p v-if="question.problem" class="problem" role="alert">{{ question.problem }}</p>
    <div class="actions">
      <button type="button" autofocus :aria-disabled="!isAsking || undefined" @click="leave">Cancel</button>
      <button ref="button" type="button" :aria-disabled="!isAsking || undefined" @keydown.enter="ignoreRepeat" @click="confirm">{{ action }}</button>
    </div>
    <p class="hidden" role="status">{{ isAsking ? "" : action }}</p>
  </dialog>
</template>
