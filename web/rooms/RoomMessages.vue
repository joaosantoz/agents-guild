<script setup lang="ts">
import type { CardLabel } from "../../contract/board.ts";
import type { RoomCallView, RoomMessageView } from "../../contract/rooms.ts";
import MentionText from "../board/MentionText.vue";
import FormattedText from "../formatted/FormattedText.vue";
import MessageImages from "../images/MessageImages.vue";
import StillPicture from "../list/StillPicture.vue";
import { hourText, longText } from "../list/time.ts";
import QuotedMessage from "../QuotedMessage.vue";
import type { LeftWork } from "./left-work.ts";
import LeftWorkLine from "./LeftWorkLine.vue";
import type { RoomLine } from "./lines.ts";
import ThreadLine from "./ThreadLine.vue";
import type { ThreadLink } from "./threads.ts";

// `threads` is null inside a thread. Apart from the room, so that a change of who answers doesn't draw every message again.
defineProps<{ readonly lines: readonly RoomLine[]; readonly found: number | null; readonly leftWork: ReadonlyMap<number, LeftWork>; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel>; readonly threads: ReadonlyMap<number, ThreadLink> | null }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openMessage: [message: number]; openConversation: [bot: number]; reply: [message: RoomMessageView]; call: [message: RoomMessageView, called: RoomCallView]; openThread: [message: number] }>();

const hasPieces = ({ images, files }: RoomMessageView): boolean => Boolean(images?.length || files?.length);
const hasWords = ({ text, quote }: RoomMessageView): boolean => text !== "" || quote !== null;
</script>

<template>
  <template v-for="{ message, by, name, day, isSameWriter, calm, troubled } in lines" :key="message.id">
    <p v-if="day" class="day">{{ day }}</p>
    <article :class="['entry', 'said', 'inRoom', by, { isSameWriter, found: message.id === found }]" :data-files-of="message.author.kind === 'bot' ? message.author.bot : ''">
      <StillPicture v-if="message.author.kind === 'bot' && !isSameWriter" :bot="message.author.bot" :size="30" />
      <p :class="by === 'user' || isSameWriter ? 'hidden' : 'name'"><strong>{{ name }}</strong><template v-if="message.isContinuation"> · Continues its earlier answer</template></p>
      <MessageImages v-if="hasPieces(message) && hasWords(message)" :images="message.images" :files="message.files" :at-milliseconds="message.atMilliseconds" :whose="null" />
      <div class="beside">
        <MessageImages v-if="hasPieces(message) && !hasWords(message)" :images="message.images" :files="message.files" :at-milliseconds="message.atMilliseconds" :whose="null" />
        <div v-else class="bubble">
          <QuotedMessage v-if="message.quote" :quote="message.quote" @open="(quote) => emit('openMessage', quote.message)" />
          <FormattedText v-if="by === 'bot'" :text="message.text" :bot="message.author.kind === 'bot' ? message.author.bot : null" :bot-name="name" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
          <p v-else class="text"><MentionText :text="message.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
          <LeftWorkLine v-if="leftWork.has(message.id)" :left="leftWork.get(message.id)!" @open="(bot) => emit('openConversation', bot)" />
        </div>
        <p class="hour">
          <time :datetime="new Date(message.atMilliseconds).toISOString()" :title="longText(message.atMilliseconds)">{{ hourText(message.atMilliseconds) }}</time>
          <button type="button" class="link" :aria-label="`Reply to ${name}`" @click="emit('reply', message)">Reply</button>
          <button v-if="threads && !message.thread" type="button" class="link" :data-thread="message.id" :aria-label="`Reply to ${name} in a thread`" @click="emit('openThread', message.id)">Reply in thread</button>
        </p>
      </div>
      <slot v-if="$slots.default" />
      <ul v-if="message.calls.length" class="called">
        <li v-for="{ call, line } in calm" :key="`${call.bot} ${call.delivery}`">{{ line.text }}</li>
        <li v-for="{ call, line } in troubled" :key="`${call.bot} ${call.delivery}`" class="problem">
          {{ line.text }}
          <button v-if="line.action" type="button" @click="emit('call', message, call)">{{ line.action === "call" ? `Call ${call.name}` : "Call again" }}</button>
        </li>
      </ul>
      <ThreadLine v-if="threads?.has(message.id)" :link="threads.get(message.id)!" :message="message.id" @open="emit('openThread', message.id)" />
    </article>
  </template>
</template>
