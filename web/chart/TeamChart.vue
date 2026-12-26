<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView, CategoryView } from "../../contract/team.ts";
import { partsOf } from "../categories/groups.ts";
import type { Ask } from "../connection.ts";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { isByHand } from "../motion/page.ts";
import { chooseLead } from "../team/requests.ts";
import { createLeadChanges } from "./changes.ts";
import ChartBranch from "./ChartBranch.vue";
import { chartOf, jobText, leftBy, leftText, widthOf } from "./tree.ts";
import { useLeadDrag } from "./useLeadDrag.ts";

const { bots, categories, isConnected, ask } = defineProps<{ readonly bots: readonly BotView[]; readonly categories: readonly CategoryView[]; readonly rowOf: (bot: number) => BotRow | undefined; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ open: [bot: number] }>();

const hint = "Drag a bot onto its new lead. The bots below it go with it.";
const section = useTemplateRef("section");
const card = useTemplateRef("card");
const changes = createLeadChanges({ send: (bot, request) => chooseLead(ask, bot, request), bots: () => bots, draw: (apply, isMoved) => void draw(apply, isMoved), cell: shallowRef });
const { shown, held, draw, take, cancel, focus } = useLeadDrag({ area: section, card, bots: changes.drawn, canBegin: () => isConnected, drop: (bot, lead, version) => void changes.drop(bot, lead, version) });
const line = computed(changes.line);
const width = ref(0);
const pointed = ref<number | null>(null);
const isSending = ref(false);
const hasFailed = ref(false);

const branches = computed(() => chartOf(partsOf(shown.value, categories).flatMap((part) => part.bots)));
const isTree = computed(() => widthOf(branches.value) <= width.value);
const hasLeads = computed(() => shown.value.some(({ lead }) => lead.bot !== null));
const left = computed(() => leftBy(shown.value));
const pointedBot = computed(() => shown.value.find(({ id }) => id === pointed.value) ?? null);

const observer = new ResizeObserver(([entry]) => entry && (width.value = entry.contentRect.width));
onMounted(() => {
  if (!section.value) return;
  width.value = section.value.clientWidth;
  observer.observe(section.value);
});
onUnmounted(() => observer.disconnect());
// The other drawing has other elements.
watch(isTree, cancel);

function undo(): void {
  const bot = changes.moved();
  void changes.undo(isByHand());
  if (bot !== null) void nextTick(() => focus(bot));
}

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
  <section ref="section" class="chart" aria-label="Team" tabindex="-1" @pointerover="point" @focusin="point" @pointerdown="take" @dragstart.prevent>
    <p v-if="!bots.length" class="details">No bots in this project yet.</p>
    <template v-else>
      <div v-if="left.size" class="leftBots">
        <div><p v-for="[name, own] in left" :key="name">{{ leftText(name, own.length) }}</p></div>
        <button type="button" class="small" :disabled="!isConnected" :aria-disabled="isSending || undefined" @click="accept">OK</button>
        <p v-if="hasFailed" class="problem" role="alert">Not saved. Try again.</p>
      </div>
      <p v-if="!hasLeads" class="details noLeads">No bot has a lead yet. <span class="byMouse">Drag a bot onto its lead.</span><span class="byFinger">Choose one in the profile of a bot, in "Answers to".</span></p>
      <p v-else-if="!isTree && bots.length > 1" class="details dragHint byMouse">{{ hint }}</p>
      <div :class="isTree ? 'tree' : 'levels'">
        <span class="you">You</span>
        <ChartBranch :branches="branches" :lead="null" :row-of="rowOf" :is-tree="isTree" @open="(bot) => emit('open', bot)" />
      </div>
      <p v-if="isTree" class="pointedJob" aria-hidden="true"><span v-if="pointedBot">{{ pointedBot.name }}: {{ jobText(pointedBot) }}</span><span v-else-if="bots.length > 1" class="byMouse">{{ hint }}</span></p>
      <div class="leadMoved" role="status"><p v-if="line"><span>{{ line.text }}</span><button v-if="line.canUndo" type="button" class="small" :disabled="!isConnected" @click="undo">Undo</button></p></div>
      <div ref="card" class="leadHand" popover="manual" aria-hidden="true">
        <template v-if="held">
          <BotPicture v-if="rowOf(held.bot.id)" :bot="held.bot.id" :size="38" :mark="null" :face="rowOf(held.bot.id)!.face" />
          <span><span class="name">{{ held.bot.name }}<span v-if="held.below" class="with"> and {{ held.below === 1 ? "1 bot" : `${held.below} bots` }}</span></span><span class="says">{{ held.text }}</span></span>
        </template>
      </div>
    </template>
  </section>
</template>
