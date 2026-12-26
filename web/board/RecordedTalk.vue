<script setup lang="ts">
import { computed, ref } from "vue";
import type { CardLabel, RecordedApprovalView } from "../../contract/board.ts";
import { atText } from "../list/time.ts";
import MentionText from "./MentionText.vue";
import { endOf, noQuestion } from "./recorded.ts";
import { authorName, type Names } from "./text.ts";

const { recorded } = defineProps<{ readonly recorded: RecordedApprovalView; readonly name: string; readonly botName: Names; readonly now: number; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel>; readonly canOpen: boolean }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [] }>();

const isWhole = ref(false);
const question = computed(() => recorded.question && endOf(recorded.question.text));
</script>

<template>
  <div class="recordedTalk" role="group" :aria-label="name">
    <template v-if="recorded.question && question">
      <p class="who">{{ authorName(recorded.question.author, botName) }} asked:</p>
      <button v-if="question.hasMore" type="button" class="link" :aria-expanded="isWhole" @click="isWhole = !isWhole">{{ isWhole ? "Show less" : "Show all" }}</button>
      <p class="text"><MentionText :text="isWhole ? recorded.question.text.trim() : question.end" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
    </template>
    <p v-else>{{ noQuestion }}</p>
    <p class="who">You wrote {{ atText(recorded.writtenAtMilliseconds, now) }}:</p>
    <p class="text"><MentionText :text="recorded.words" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
    <p class="who">Recorded by {{ botName(recorded.recordedBy) }} {{ atText(recorded.recordedAtMilliseconds, now) }}.<template v-if="canOpen">{{ " " }}<button type="button" class="link" @click="emit('openMessage')">Open the message</button></template></p>
  </div>
</template>
