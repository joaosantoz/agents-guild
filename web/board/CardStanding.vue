<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from "vue";
import type { CardConflictView, CardLabel, OpenPullRequestView } from "../../contract/board.ts";
import { elapsedText } from "../agents/rows.ts";
import { longText } from "../list/time.ts";
import CardKey from "./CardKey.vue";
import { checksLine, conflictFiles, turnText } from "./pull-requests.ts";
import PullRequestLink from "./PullRequestLink.vue";
import type { Names } from "./text.ts";

const { pullRequests, conflicts, prefix, labels, botName } = defineProps<{ readonly pullRequests: readonly OpenPullRequestView[]; readonly conflicts: readonly CardConflictView[]; readonly prefix: string; readonly labels: ReadonlyMap<string, CardLabel>; readonly botName: Names }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => clearInterval(clock));

const rows = computed(() => pullRequests.map((one) => ({ ...one, line: checksLine(one.checks, now.value) })));
const inConflict = computed(() => conflicts.map((conflict) => {
  const key = `${prefix}-${conflict.card}`;
  return { ...conflict, key, label: labels.get(key), ...conflictFiles(conflict) };
}));

// The field where the user writes is below these rows, and stays where it is on the screen when they change.
const root = useTemplateRef("root");
watch(() => JSON.stringify([pullRequests, conflicts]), async () => {
  const area = root.value?.closest("dialog");
  const field = document.activeElement;
  if (!area?.contains(field) || !field?.matches("input, textarea, select")) return;
  const before = field.getBoundingClientRect().top;
  await nextTick();
  area.scrollTop += field.getBoundingClientRect().top - before;
});
</script>

<template>
  <div ref="root" class="cardStanding">
    <ul v-if="pullRequests.length" role="list" aria-label="Pull requests">
      <li v-for="one in rows" :key="one.link">
        <PullRequestLink :link="one.link" /> · {{ turnText(one, botName) }} <span class="quiet">· <span class="time" :title="longText(one.last.createdAtMilliseconds)">{{ elapsedText(now - one.last.createdAtMilliseconds) }}</span></span>
        <p v-if="one.line" class="quiet"><span v-if="one.line.text" :class="{ failedChecks: one.line.isFailed }">{{ one.line.text }}<template v-for="({ name, href }, index) in one.line.failures" :key="index">{{ index ? ", " : "" }}<a v-if="href" class="pullRequest" :href="href" :title="href" target="_blank" rel="noopener noreferrer">{{ name }}</a><template v-else>{{ name }}</template></template>{{ one.line.more ? ` and ${one.line.more} more` : "" }}</span>{{ one.line.text && one.line.notes.length ? " · " : "" }}{{ one.line.notes.join(" · ") }}</p>
      </li>
    </ul>
    <template v-if="inConflict.length">
      <ul role="list" aria-label="Conflicts">
        <li v-for="one in inConflict" :key="one.card">
          <p>Conflicts with <CardKey v-if="one.label" :text="one.key" :label="one.label" @open="(label) => emit('openCard', label)" /><template v-else>{{ one.key }}</template> of {{ botName(one.bot) }} · {{ one.count }}</p>
          <p class="quiet">{{ one.names }}</p>
        </li>
      </ul>
      <p class="quiet">Only what is in commits was compared. The bots solve it between them.</p>
    </template>
  </div>
</template>
