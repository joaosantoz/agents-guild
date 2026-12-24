<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { chosenBot } from "./chosen.ts";
import { createConversationModel } from "./model.ts";
import { conversationRequests } from "./requests.ts";
import { emptyText, shownOf } from "./text.ts";

const { team, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly ask: Ask }>();

const millisecondsBetweenReads = 2000;
const nearTheEnd = 40;
const nearTheStart = 200;

const model = createConversationModel(conversationRequests(ask), shallowRef);
const conversation = computed(() => model.conversation.value);
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const bots = computed(() => known.value?.bots ?? []);
const botName = computed(() => bots.value.find(({ id }) => id === conversation.value?.bot)?.name ?? "A removed bot");
const entries = computed(() => shownOf(conversation.value?.entries ?? [], botName.value));
const empty = computed(() => conversation.value && emptyText(conversation.value));
const area = useTemplateRef("area");
const hasNewBelow = ref(false);
let isAtEnd = true;

function toEnd(): void {
  const element = area.value;
  if (element) element.scrollTop = element.scrollHeight;
  isAtEnd = true;
  hasNewBelow.value = false;
}

async function scrolled(): Promise<void> {
  const element = area.value;
  if (!element) return;
  isAtEnd = element.scrollHeight - element.scrollTop - element.clientHeight < nearTheEnd;
  if (isAtEnd) hasNewBelow.value = false;
  if (element.scrollTop < nearTheStart) await model.readOlder();
}

watch(
  () => model.conversation.value,
  async (next, previous) => {
    const element = area.value;
    const isOther = next?.bot !== previous?.bot || (next?.startedAgain && next.entries !== previous?.entries);
    const addedAbove = !isOther && previous?.entries.length && next?.entries[0]?.id !== previous.entries[0]?.id;
    const fromTheEnd = element ? element.scrollHeight - element.scrollTop : 0;
    const addedBelow = next?.entries.at(-1)?.id !== previous?.entries.at(-1)?.id;
    if (isOther) isAtEnd = true;
    await nextTick();
    if (addedAbove && !addedBelow && element) element.scrollTop = element.scrollHeight - fromTheEnd;
    else if (isAtEnd) toEnd();
    else if (addedBelow) hasNewBelow.value = true;
  },
);

const section = useTemplateRef("section");
watch(
  chosenBot,
  async (bot) => {
    void model.show(bot);
    await nextTick();
    section.value?.scrollIntoView({ block: "start" });
  },
  { immediate: true },
);
const timer = setInterval(() => {
  if (document.visibilityState === "visible") void model.poll();
}, millisecondsBetweenReads);
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section v-if="conversation" ref="section" class="conversation" aria-labelledby="conversation-title">
    <header>
      <h2 id="conversation-title">Conversation</h2>
      <div class="tools">
        <select :value="conversation.bot" aria-label="Bot" @change="chosenBot = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
        </select>
        <button type="button" @click="chosenBot = null">Close</button>
      </div>
    </header>
    <p v-if="conversation.problem" class="problem" role="alert">{{ conversation.problem }}</p>
    <p v-if="conversation.startedAgain" class="notice">The conversation was replaced or cut. This is what it has now.</p>
    <div ref="area" class="entries" tabindex="0" :aria-label="`Conversation of ${botName}`" @scroll.passive="scrolled">
      <button v-if="conversation.older !== null" type="button" class="link" @click="model.readOlder()">Show what came before</button>
      <p v-if="empty" class="empty">{{ empty }}</p>
      <template v-for="entry in entries" :key="entry.id">
        <details v-if="entry.kind === 'steps'" class="entry steps">
          <summary>{{ entry.titles.length === 1 ? "1 step" : `${entry.titles.length} steps` }}</summary>
          <ul>
            <li v-for="step in entry.titles" :key="step.id" class="text">{{ step.title }}</li>
          </ul>
        </details>
        <article v-else :class="['entry', { reply: entry.isReply }]">
          <p v-if="entry.from" class="details">{{ entry.from }} · {{ new Date(entry.atMilliseconds).toLocaleString() }}<template v-if="entry.state"> · {{ entry.state }}</template></p>
          <p class="text">{{ entry.text }}</p>
          <p v-if="entry.cut" class="details">{{ entry.cut }}</p>
        </article>
      </template>
    </div>
    <button v-if="hasNewBelow" type="button" @click="toEnd">New text below</button>
    <p class="details">Work that the bot does in the background isn't read here, so it isn't known if there is any.</p>
  </section>
</template>
