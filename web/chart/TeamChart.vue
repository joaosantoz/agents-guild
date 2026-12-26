<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import type { BotView, CategoryView } from "../../contract/team.ts";
import { partsOf } from "../categories/groups.ts";
import type { Ask } from "../connection.ts";
import type { BotRow } from "../list/bot-row.ts";
import { chooseLead } from "../team/requests.ts";
import ChartBranch from "./ChartBranch.vue";
import { chartOf, jobText, leftBy, leftText, widthOf } from "./tree.ts";

const { bots, categories, ask } = defineProps<{ readonly bots: readonly BotView[]; readonly categories: readonly CategoryView[]; readonly rowOf: (bot: number) => BotRow | undefined; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ open: [bot: number] }>();

const section = useTemplateRef("section");
const width = ref(0);
const pointed = ref<number | null>(null);
const isSending = ref(false);
const hasFailed = ref(false);

const branches = computed(() => chartOf(partsOf(bots, categories).flatMap((part) => part.bots)));
const isTree = computed(() => widthOf(branches.value) <= width.value);
const hasLeads = computed(() => bots.some(({ lead }) => lead.bot !== null));
const left = computed(() => leftBy(bots));
const pointedBot = computed(() => bots.find(({ id }) => id === pointed.value) ?? null);

const observer = new ResizeObserver(([entry]) => entry && (width.value = entry.contentRect.width));
onMounted(() => {
  if (!section.value) return;
  width.value = section.value.clientWidth;
  observer.observe(section.value);
});
onUnmounted(() => observer.disconnect());

function point({ target }: Event): void {
  const bot = (target as Element).closest<HTMLElement>("[data-bot]");
  if (bot) pointed.value = Number(bot.dataset["bot"]);
}

// The user says that these bots answer to them, so no browser shows the line again. One that got another lead meanwhile keeps it.
async function accept(): Promise<void> {
  if (isSending.value) return;
  isSending.value = true;
  hasFailed.value = false;
  const sent = await Promise.all([...left.value.values()].flat().map(({ id, lead }) => chooseLead(ask, id, { version: lead.version, lead: null })));
  isSending.value = false;
  hasFailed.value = sent.some((one) => one.kind === "refused" && one.refusal.code !== "lead_changed");
  if (!hasFailed.value) section.value?.focus();
}
</script>

<template>
  <section ref="section" class="chart" aria-label="Team" tabindex="-1" @pointerover="point" @focusin="point">
    <p v-if="!bots.length" class="details">No bots in this project yet.</p>
    <template v-else>
      <div v-if="left.size" class="leftBots">
        <div><p v-for="[name, own] in left" :key="name">{{ leftText(name, own.length) }}</p></div>
        <button type="button" class="small" :disabled="!isConnected" :aria-disabled="isSending || undefined" @click="accept">OK</button>
        <p v-if="hasFailed" class="problem" role="alert">Not saved. Try again.</p>
      </div>
      <p v-if="!hasLeads" class="details noLeads">No bot has a lead yet. Choose one in the profile of a bot, in "Answers to".</p>
      <div :class="isTree ? 'tree' : 'levels'">
        <span class="you">You</span>
        <ChartBranch :branches="branches" :lead="null" :row-of="rowOf" :is-tree="isTree" @open="(bot) => emit('open', bot)" />
      </div>
      <p v-if="isTree" class="pointedJob" aria-hidden="true"><span v-if="pointedBot">{{ pointedBot.name }}: {{ jobText(pointedBot) }}</span></p>
    </template>
  </section>
</template>
