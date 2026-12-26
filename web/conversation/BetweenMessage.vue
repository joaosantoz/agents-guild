<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { ShownQuote } from "../../contract/quotes.ts";
import { mentioned } from "../board/mentions.ts";
import { useArea } from "../files/area.ts";
import { oneLine } from "../formatted/plain.ts";
import FormattedText from "../formatted/FormattedText.vue";
import InlineButton from "../InlineButton.vue";
import BotPicture from "../list/BotPicture.vue";
import { hourText, longText } from "../list/time.ts";
import QuotedMessage from "../QuotedMessage.vue";
import { type Between, hasMoreThanWords, namesText, type Other } from "./between.ts";

// `bots` are the ones that still exist. The conversation of a removed one doesn't open. One that is alone in its sign is
// always whole, and it stays whole when another message joins it.
const { entry, bot, bots, isAlone, isFound, time = null, canReply, prefixes, labels } = defineProps<{ readonly time?: string | null; readonly entry: Between; readonly bot: number; readonly bots: ReadonlySet<number>; readonly isAlone: boolean; readonly isFound: boolean; readonly canReply: boolean; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openQuote: [quote: ShownQuote]; openOther: [other: Other]; reply: [] }>();

const root = useTemplateRef("root");
const short = useTemplateRef("short");
const isOpen = ref(isAlone);
const isCut = ref(false);
const line = computed(() => oneLine(entry.text));
const hasMore = computed(() => isCut.value || entry.cut !== null || hasMoreThanWords(entry.text) || mentioned([entry.text], prefixes).some((key) => labels.has(key)));
const isWhole = computed(() => isAlone || (isOpen.value && hasMore.value));
const names = computed(() => namesText(entry.others.map(({ name }) => name)));
const between = (index: number): string => {
  if (index === 0) return "";
  return index === entry.others.length - 1 ? " and " : ", ";
};

const isLonger = (): boolean => (short.value?.clientHeight ? short.value.scrollHeight > short.value.clientHeight + 1 : isCut.value);
const place = useArea();
const observer = new ResizeObserver(() => {
  const next = isLonger();
  if (next === isCut.value || !root.value) return;
  const redraw = () => void (isCut.value = next);
  if (place) place({ place: root.value, redraw });
  else redraw();
});
// Before the conversation goes to its end, so the button already has its line.
onMounted(() => (isCut.value = isLonger()));
watch(short, (element) => {
  observer.disconnect();
  if (element) observer.observe(element);
}, { flush: "post", immediate: true });
onUnmounted(() => observer.disconnect());
watch(() => isFound, (isNow) => isNow && (isOpen.value = true), { immediate: true });

async function toggle(): Promise<void> {
  const { value: element } = root;
  isOpen.value = !isOpen.value;
  await nextTick();
  // The end of a long text can be far below its beginning.
  if (!isOpen.value) element?.scrollIntoView({ block: "nearest" });
  // The conversation measures itself again, as when the steps open, so a later change doesn't take it to the end.
  element?.dispatchEvent(new Event("toggle"));
}
</script>

<template>
  <article ref="root" :tabindex="isFound ? -1 : undefined" class="between" :class="{ found: isFound }" :aria-label="`Message ${entry.way.toLowerCase()} ${names}, ${hourText(entry.atMilliseconds)}`">
    <div class="betweenFirst">
      <BotPicture v-if="entry.others[0]" :bot="entry.others[0].bot" :size="20" />
      <p class="betweenNames">{{ entry.way }} <template v-for="(other, index) in entry.others" :key="other.bot">{{ between(index) }}<InlineButton v-if="bots.has(other.bot)" title="Show this message in the other conversation" @press="emit('openOther', other)">{{ other.name }}</InlineButton><strong v-else>{{ other.name }}</strong></template></p>
      <button v-if="canReply && entry.message !== null" type="button" class="link betweenReply" :aria-label="`Reply to ${names}`" @click="emit('reply')">Reply</button>
      <time :datetime="new Date(entry.atMilliseconds).toISOString()" :title="longText(entry.atMilliseconds)">{{ time ?? hourText(entry.atMilliseconds) }}</time>
    </div>
    <QuotedMessage v-if="entry.quote" :quote="entry.quote" @open="(quote) => emit('openQuote', quote)" />
    <template v-if="isWhole">
      <FormattedText :text="entry.text" :bot="entry.writer?.bot ?? bot" :bot-name="entry.writer?.name ?? ''" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" />
      <p v-if="entry.cut" class="cutText">{{ entry.cut }}</p>
    </template>
    <p v-else ref="short" class="betweenShort">{{ line }}</p>
    <button v-if="hasMore && !isAlone" type="button" class="link betweenMore" :aria-expanded="isWhole" @click="toggle">{{ isWhole ? "Show less" : "Show all" }}</button>
    <ul v-if="entry.states.length" class="betweenStates">
      <li v-for="state in entry.states" :key="state">{{ state }}</li>
    </ul>
  </article>
</template>
