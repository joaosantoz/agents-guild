<script setup lang="ts">
import type { CardLabel } from "../../contract/board.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import MentionText from "../board/MentionText.vue";
import FormattedText from "../formatted/FormattedText.vue";
import Icon from "../Icon.vue";
import { hourText, longText, stampText } from "../list/time.ts";
import MessageImages from "../images/MessageImages.vue";
import { lineOf } from "../images/shown.ts";
import QuotedMessage from "../QuotedMessage.vue";
import type { Between, Other } from "./between.ts";
import BetweenMessage from "./BetweenMessage.vue";
import BetweenSign from "./BetweenSign.vue";
import { type Row, signLabel, signText } from "./signs.ts";
import AnsweredBox from "../questions/AnsweredBox.vue";
import StartedCard from "./StartedCard.vue";
import type { Said } from "./text.ts";

// Apart from the conversation, so that a change of the state of the bot doesn't draw every message again.
const { found, noon, openWaits } = defineProps<{ readonly noon: number; readonly bot: number; readonly botName: string; readonly bots: ReadonlySet<number>; readonly rows: readonly Row[]; readonly found: string | null; readonly openWaits: ReadonlySet<number>; readonly canWrite: boolean; readonly prefixes: readonly string[]; readonly prefix: string; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ openCard: [card: Pick<CardLabel, "project" | "number">]; openQuote: [quote: ShownQuote]; openOther: [other: Other]; reply: [entry: { readonly message: number | null; readonly from: string; readonly text: string }] }>();

const opens = ({ id, way, others }: Between): boolean => id === found || (way === "From" && others.some(({ target }) => target.delivery !== null && openWaits.has(target.delivery)));
// The line of the day can be far above a message that was looked for.
const timeOf = (id: string, atMilliseconds: number): string => (id === found ? stampText(atMilliseconds, noon) : hourText(atMilliseconds));
const hasPieces = ({ images, files }: Said): boolean => images.length + files.length > 0;
const hasWords = ({ text, quote }: Said): boolean => text !== "" || quote !== null;
</script>

<template>
  <template v-for="{ entry, day, isFirstNew, isSameWriter } in rows" :key="entry.id">
    <p v-if="day" class="day">{{ day }}</p>
    <p v-if="isFirstNew" class="newLine">New</p>
    <BetweenSign v-if="entry.kind === 'sign'" :text="signText(entry.messages)" :opens="entry.messages.some(opens)">
      <BetweenMessage v-for="one in entry.messages" :key="one.id" class="entry" :entry="one" :bot="bot" :bots="bots" :is-alone="entry.messages.length === 1" :is-found="one.id === found" :time="timeOf(one.id, one.atMilliseconds)" :can-reply="canWrite && one.way === 'From'" :prefixes="prefixes" :labels="labels" @open-card="(label) => emit('openCard', label)" @open-quote="(quote) => emit('openQuote', quote)" @open-other="(other) => emit('openOther', other)" @reply="emit('reply', { message: one.message, from: one.others[0]?.name ?? '', text: one.text })" />
    </BetweenSign>
    <BetweenSign v-else-if="entry.kind === 'reminder' || entry.kind === 'ofCard'" :text="entry.sign" :labels="labels" @open-card="(label) => emit('openCard', label)" :opens="entry.id === found || openWaits.has(entry.delivery)">
      <article :tabindex="entry.id === found ? -1 : undefined" class="entry between" :class="{ found: entry.id === found }" :aria-label="signLabel(entry.sign)">
        <p v-if="entry.kind === 'ofCard'" class="text"><MentionText :text="entry.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
        <p v-else class="text">{{ entry.text }}</p>
        <p v-for="state in entry.states" :key="state" class="details">{{ state }}</p>
      </article>
    </BetweenSign>
    <div v-else-if="entry.kind === 'started'" :tabindex="entry.id === found ? -1 : undefined" class="entry started" :class="{ found: entry.id === found, ofBot: entry.card.startedBy.kind === 'bot' }">
      <StartedCard :card="entry.card" :run="entry.states.length ? null : entry.card.run" :prefix="prefix" :time="timeOf(entry.id, entry.atMilliseconds)" :text="entry.text" :cut="entry.cut" :opens="entry.id === found || openWaits.has(entry.delivery)" @open-card="(card) => emit('openCard', card)" />
      <p v-for="state in entry.states" :key="state" class="details">{{ state }}</p>
    </div>
    <details v-else-if="entry.kind === 'steps'" class="entry steps" :class="{ isSameWriter }">
      <summary><Icon name="terminal" /><span>{{ entry.titles.length === 1 ? "1 step" : `${entry.titles.length} steps` }}</span><Icon name="forward" /></summary>
      <ul>
        <li v-for="step in entry.titles" :key="step.id" class="text">{{ step.title }}</li>
      </ul>
    </details>
    <AnsweredBox v-else-if="entry.kind === 'answered'" class="entry" :past="entry.past" />
    <article v-else :tabindex="entry.id === found ? -1 : undefined" :class="['entry', 'said', entry.by, { isSameWriter, found: entry.id === found, isNote: !entry.from }]">
      <p v-if="entry.from" :class="entry.by === 'other' ? 'details who' : 'hidden'">{{ entry.from }}</p>
      <MessageImages v-if="hasPieces(entry) && hasWords(entry)" :images="entry.images" :files="entry.files" :at-milliseconds="entry.atMilliseconds" :whose="botName" />
      <div class="beside">
        <MessageImages v-if="hasPieces(entry) && !hasWords(entry)" :images="entry.images" :files="entry.files" :at-milliseconds="entry.atMilliseconds" :whose="botName" />
        <div v-else class="bubble">
          <QuotedMessage v-if="entry.quote" :quote="entry.quote" @open="(quote) => emit('openQuote', quote)" />
          <FormattedText v-if="entry.isFromBot" :text="entry.text" :bot="bot" :bot-name="entry.from" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
          <p v-else class="text"><MentionText :text="entry.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
          <p v-if="entry.cut" class="cutText">{{ entry.cut }}</p>
        </div>
        <p v-if="entry.from" class="hour">
          <time :datetime="new Date(entry.atMilliseconds).toISOString()" :title="longText(entry.atMilliseconds)">{{ timeOf(entry.id, entry.atMilliseconds) }}</time>
          <button v-if="canWrite && entry.message !== null" type="button" class="link" :aria-label="`Reply to ${entry.from}`" @click="emit('reply', { message: entry.message, from: entry.from, text: lineOf({ images: entry.images.length, files: entry.files.length }, entry.text, entry.files[0]?.name) })">Reply</button>
        </p>
      </div>
      <p v-if="entry.state" class="details state"><component :is="entry.note ? 'strong' : 'span'">{{ entry.state }}</component></p>
      <p v-if="entry.note" class="details state">{{ entry.note }}</p>
    </article>
  </template>
</template>
