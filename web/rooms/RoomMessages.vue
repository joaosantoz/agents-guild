<script setup lang="ts">
import type { CardLabel } from "../../contract/board.ts";
import type { RoomCallView, RoomMessageView } from "../../contract/rooms.ts";
import MentionText from "../board/MentionText.vue";
import FormattedText from "../formatted/FormattedText.vue";
import BotPicture from "../list/BotPicture.vue";
import { hourText } from "../list/time.ts";
import QuotedMessage from "../QuotedMessage.vue";
import type { LeftWork } from "./left-work.ts";
import LeftWorkLine from "./LeftWorkLine.vue";
import type { RoomLine } from "./lines.ts";
import type { ThreadLink } from "./threads.ts";

// `threads` is null inside a thread. Apart from the room, so that a change of who answers doesn't draw every message again.
defineProps<{ readonly lines: readonly RoomLine[]; readonly found: number | null; readonly leftWork: ReadonlyMap<number, LeftWork>; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel>; readonly threads: ReadonlyMap<number, ThreadLink> | null }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [message: number]; openConversation: [bot: number]; reply: [message: RoomMessageView]; call: [message: RoomMessageView, called: RoomCallView]; openThread: [message: number] }>();
</script>

<template>
  <template v-for="{ message, by, name, day, isSameWriter, calm, troubled } in lines" :key="message.id">
    <p v-if="day" class="day">{{ day }}</p>
    <article :class="['entry', 'said', 'inRoom', by, { isSameWriter, found: message.id === found }]">
      <BotPicture v-if="message.author.kind === 'bot' && !isSameWriter" :bot="message.author.bot" :size="30" />
      <p :class="by === 'user' || isSameWriter ? 'hidden' : 'name'"><strong>{{ name }}</strong><template v-if="message.isContinuation"> · Continues its earlier answer</template></p>
      <div class="beside">
        <div class="bubble">
          <QuotedMessage v-if="message.quote" :quote="message.quote" @open="(quote) => emit('openMessage', quote.message)" />
          <FormattedText v-if="by === 'bot'" :text="message.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
          <p v-else class="text"><MentionText :text="message.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
          <LeftWorkLine v-if="leftWork.has(message.id)" :left="leftWork.get(message.id)!" @open="(bot) => emit('openConversation', bot)" />
        </div>
        <p class="hour">
          <time :datetime="new Date(message.atMilliseconds).toISOString()" :title="new Date(message.atMilliseconds).toLocaleString()">{{ hourText(message.atMilliseconds) }}</time>
          <button type="button" class="link" :aria-label="`Reply to ${name}`" @click="emit('reply', message)">Reply</button>
          <button v-if="threads && !message.thread" type="button" class="link" :data-thread="message.id" :aria-label="`Reply to ${name} in a thread`" @click="emit('openThread', message.id)">Reply in thread</button>
        </p>
      </div>
      <ul v-if="message.calls.length" class="called">
        <li v-for="{ call, line } in calm" :key="`${call.bot} ${call.delivery}`">{{ line.text }}</li>
        <li v-for="{ call, line } in troubled" :key="`${call.bot} ${call.delivery}`" class="problem">
          {{ line.text }}
          <button v-if="line.action" type="button" @click="emit('call', message, call)">{{ line.action === "call" ? `Call ${call.name}` : "Call again" }}</button>
        </li>
      </ul>
      <template v-for="thread in [threads?.get(message.id)]" :key="message.id">
        <p v-if="thread" class="threadLine">
          <button type="button" class="link" :data-thread="message.id" :aria-label="thread.label" @click="emit('openThread', message.id)">{{ thread.text }}</button>
          <strong v-if="thread.isNew">new</strong>
          <span v-if="thread.state" :class="[thread.state.kind, { pill: thread.state.kind === 'asks' }]"><span v-if="thread.state.kind === 'failed'" class="mark problem" aria-hidden="true">!</span>{{ thread.state.text }}</span>
        </p>
      </template>
    </article>
  </template>
</template>
