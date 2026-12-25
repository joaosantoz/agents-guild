<script setup lang="ts">
import type { CardLabel } from "../../contract/board.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import MentionText from "../board/MentionText.vue";
import FormattedText from "../formatted/FormattedText.vue";
import Icon from "../Icon.vue";
import { hourText } from "../list/time.ts";
import QuotedMessage from "../QuotedMessage.vue";
import type { Line, Said } from "./text.ts";

// Apart from the conversation, so that a change of the state of the bot doesn't draw every message again.
defineProps<{ readonly bot: number; readonly lines: readonly Line[]; readonly found: string | null; readonly canWrite: boolean; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openQuote: [quote: ShownQuote]; reply: [entry: Said] }>();
</script>

<template>
  <template v-for="{ entry, day, isFirstNew, isSameWriter } in lines" :key="entry.id">
    <p v-if="day" class="day">{{ day }}</p>
    <p v-if="isFirstNew" class="newLine">New</p>
    <details v-if="entry.kind === 'steps'" class="entry steps" :class="{ isSameWriter }">
      <summary><Icon name="terminal" /><span>{{ entry.titles.length === 1 ? "1 step" : `${entry.titles.length} steps` }}</span><Icon name="forward" /></summary>
      <ul>
        <li v-for="step in entry.titles" :key="step.id" class="text">{{ step.title }}</li>
      </ul>
    </details>
    <article v-else :class="['entry', 'said', entry.by, { isSameWriter, found: entry.id === found, isNote: !entry.from }]">
      <p v-if="entry.from" :class="entry.by === 'other' ? 'details who' : 'hidden'">{{ entry.from }}</p>
      <div class="beside">
        <div class="bubble">
          <QuotedMessage v-if="entry.quote" :quote="entry.quote" @open="(quote) => emit('openQuote', quote)" />
          <FormattedText v-if="entry.isFromBot" :text="entry.text" :bot="entry.otherBot ?? bot" :bot-name="entry.from" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
          <p v-else class="text"><MentionText :text="entry.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
          <p v-if="entry.cut" class="cutText">{{ entry.cut }}</p>
        </div>
        <p v-if="entry.from" class="hour">
          <time :datetime="new Date(entry.atMilliseconds).toISOString()" :title="new Date(entry.atMilliseconds).toLocaleString()">{{ hourText(entry.atMilliseconds) }}</time>
          <button v-if="canWrite && entry.message !== null" type="button" class="link" :aria-label="`Reply to ${entry.from}`" @click="emit('reply', entry)">Reply</button>
        </p>
      </div>
      <p v-if="entry.state" class="details state"><component :is="entry.note ? 'strong' : 'span'">{{ entry.state }}</component></p>
      <p v-if="entry.note" class="details state">{{ entry.note }}</p>
    </article>
  </template>
</template>
