<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import type { TeamState, TeamView } from "../../contract/team.ts";
import MentionText from "../board/MentionText.vue";
import { useCardLabels } from "../board/useCardLabels.ts";
import type { Ask } from "../connection.ts";
import { followEnd } from "../following.ts";
import QuotedMessage from "../QuotedMessage.vue";
import { holdPlace } from "../holding.ts";
import { isWriting } from "../last-choice.ts";
import { replyInConversation } from "../reply.ts";
import { useActive } from "../projects/active.ts";
import { closeConversation, showConversationOf } from "./chosen.ts";
import { createConversationModel } from "./model.ts";
import { conversationRequests } from "./requests.ts";
import BackgroundWork from "./BackgroundWork.vue";
import type { OpenConversation } from "./open.ts";
import { moveAfter } from "./scroll.ts";
import { entryOf, type Target } from "./target.ts";
import { emptyText, shownOf } from "./text.ts";

const { team, project, chosen, areAgentsLive, mark, ask } = defineProps<{ readonly project: number; readonly chosen: OpenConversation; readonly team: NonNullable<TeamState>; readonly areAgentsLive: boolean; readonly mark: string | null; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openQuote: [bot: number, quote: ShownQuote] }>();

const millisecondsBetweenReads = 2000;
const nearTheStart = 200;
const aboveFound = 12;

const model = createConversationModel(conversationRequests(ask), shallowRef);
const conversation = computed(() => model.conversation.value);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const bots = computed(() => (known.value?.bots ?? []).filter((bot) => bot.project === project));
const own = computed(() => bots.value.find(({ id }) => id === conversation.value?.bot));
const botName = computed(() => bots.value.find(({ id }) => id === conversation.value?.bot)?.name ?? "A removed bot");
const canWrite = computed(() => bots.value.some(({ id }) => id === conversation.value?.bot));
const entries = computed(() => shownOf(conversation.value?.entries ?? [], botName.value));
const prefixes = computed(() => (known.value?.projects ?? []).map(({ cardPrefix }) => cardPrefix));
const labels = useCardLabels(ask, () => entries.value.flatMap((entry) => (entry.kind === "steps" ? [] : [entry.text])), () => prefixes.value, () => mark);
const empty = computed(() => conversation.value && emptyText(conversation.value));
const area = useTemplateRef("area");
const { hasNewBelow, isAtEnd, toEnd, measure, placed } = followEnd(area);
const found = ref<string | null>(null);
const isMissing = ref(false);

async function scrolled(): Promise<void> {
  measure();
  if (area.value?.clientHeight && area.value.scrollTop < nearTheStart) await model.readOlder();
}

watch(
  () => model.conversation.value,
  async (next, previous) => {
    const move = moveAfter(previous, next, isAtEnd());
    const element = area.value;
    const fromTheEnd = element ? element.scrollHeight - element.scrollTop : 0;
    await nextTick();
    if (move === "end") toEnd();
    else if (move === "keepLine" && element) element.scrollTop = element.scrollHeight - fromTheEnd;
    else if (move === "offer") hasNewBelow.value = true;
  },
);

// A label is longer than its key, so the entries grow when the labels arrive.
watch(labels, async () => {
  if (area.value) await holdPlace(area.value, isAtEnd(), toEnd, () => nextTick());
});

async function goTo(target: Target): Promise<void> {
  const isThere = await model.find(target);
  if (chosen.target !== target) return;
  isMissing.value = !isThere;
  found.value = entryOf(conversation.value?.entries ?? [], target);
  await nextTick();
  const element = area.value;
  const entry = element?.querySelector<HTMLElement>(".entry.found");
  if (!element || !entry) return;
  if (chosen.saved && !isWriting(document.activeElement)) element.focus({ preventScroll: true });
  element.scrollTop += entry.getBoundingClientRect().top - element.getBoundingClientRect().top - aboveFound;
  placed();
}

const section = useTemplateRef("section");
watch(
  () => chosen,
  async ({ bot, target, saved }) => {
    found.value = null;
    isMissing.value = !target && saved !== null;
    void model.show(bot);
    if (target) void goTo(target);
    await nextTick();
    section.value?.scrollIntoView({ block: "start" });
  },
  { immediate: true },
);
const isActive = useActive();
const timer = setInterval(() => {
  if (isActive.value && document.visibilityState === "visible") void model.poll();
}, millisecondsBetweenReads);
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section v-if="conversation" ref="section" class="conversation" aria-labelledby="conversation-title">
    <header>
      <h2 id="conversation-title">Conversation</h2>
      <div class="tools">
        <select :value="conversation.bot" aria-label="Bot" @change="showConversationOf({ id: Number(($event.target as HTMLSelectElement).value), project })">
          <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
        </select>
        <button type="button" @click="closeConversation(project)">Close</button>
      </div>
    </header>
    <p v-if="conversation.problem" class="problem" role="alert">{{ conversation.problem }}</p>
    <p v-if="conversation.startedAgain" class="notice">The conversation was replaced or cut. This is what it has now.</p>
    <div v-if="isMissing && chosen.saved" class="notice" role="status">
      <p>This message isn't in the part of the conversation that the page read. This is the text that the app saved:</p>
      <p class="text savedText">{{ chosen.saved.text }}</p>
      <p v-if="chosen.saved.note" class="details">{{ chosen.saved.note }}</p>
    </div>
    <p v-else-if="isMissing" class="notice" role="status">This message isn't in the recent part of the conversation. Scroll up to look for it.</p>
    <div ref="area" class="entries" tabindex="0" :aria-label="`Conversation of ${botName}`" @scroll.passive="scrolled" @toggle.capture="measure">
      <button v-if="conversation.older !== null" type="button" class="link" @click="model.readOlder()">Show what came before</button>
      <p v-if="empty" class="empty">{{ empty }}</p>
      <template v-for="entry in entries" :key="entry.id">
        <details v-if="entry.kind === 'steps'" class="entry steps">
          <summary>{{ entry.titles.length === 1 ? "1 step" : `${entry.titles.length} steps` }}</summary>
          <ul>
            <li v-for="step in entry.titles" :key="step.id" class="text">{{ step.title }}</li>
          </ul>
        </details>
        <article v-else :class="['entry', { reply: entry.isReply, found: entry.id === found }]">
          <p v-if="entry.from" class="details">{{ entry.from }} · {{ new Date(entry.atMilliseconds).toLocaleString() }}<template v-if="entry.state"> · {{ entry.state }}</template></p>
          <QuotedMessage v-if="entry.quote" :quote="entry.quote" @open="(quote) => conversation && emit('openQuote', conversation.bot, quote)" />
          <p class="text"><MentionText :text="entry.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
          <p v-if="entry.cut" class="details">{{ entry.cut }}</p>
          <button v-if="canWrite && entry.message !== null" type="button" class="link" :aria-label="`Reply to ${entry.from}`" @click="replyInConversation(conversation.bot, { message: entry.message, from: entry.from, text: entry.text })">Reply</button>
        </article>
      </template>
    </div>
    <button v-if="hasNewBelow" type="button" @click="toEnd">New text below</button>
    <BackgroundWork v-if="own" :key="own.id" :bot="own" :are-agents-live="areAgentsLive" />
  </section>
</template>
