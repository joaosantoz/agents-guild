<script setup lang="ts">
import { computed, nextTick, onDeactivated, onUnmounted, ref, useId, useTemplateRef, watch } from "vue";
import type { RoomTurnView } from "../../contract/rooms.ts";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { queueOf } from "./queue.ts";
import type { NameOf } from "./text.ts";

const { turns, nameOf, rows, notice } = defineProps<{ readonly turns: readonly RoomTurnView[]; readonly nameOf: NameOf; readonly rows: ReadonlyMap<number, BotRow>; readonly notice: string | null; readonly calls: string }>();
const emit = defineEmits<{ toField: []; answer: [bot: number] }>();

const id = useId();
const queue = computed(() => queueOf(turns, nameOf, (bot) => rows.get(bot) ?? null));
const first = computed(() => queue.value.first ?? (queue.value.needs.length ? null : notice));
const isOpen = ref(false);
const root = useTemplateRef("root");
const button = useTemplateRef("button");
const list = useTemplateRef("list");

// The list closes when there is nothing more to show, and the focus of its button goes to the field.
watch(() => queue.value.hasMore, (hasMore) => !hasMore && void close(), { flush: "pre" });

// What had the focus leaves with the list, or with its button.
async function close(): Promise<void> {
  const { activeElement } = document;
  const hadFocus = activeElement !== null && (activeElement === button.value || list.value?.contains(activeElement));
  isOpen.value = false;
  await nextTick();
  if (!hadFocus) return;
  if (button.value) button.value.focus();
  else emit("toField");
}

function press(event: Event): void {
  if (!(event instanceof KeyboardEvent) || event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  void close();
}
const pressOutside = ({ target }: Event) => target instanceof Node && !root.value?.contains(target) && (isOpen.value = false);
function listen(isListening: boolean): void {
  const change = isListening ? "addEventListener" : "removeEventListener";
  document[change]("keydown", press, { capture: true });
  document[change]("pointerdown", pressOutside, { capture: true });
}
watch(isOpen, listen);
// A conversation that is kept out of the page doesn't take the keys of the next one.
onDeactivated(() => (isOpen.value = false));
onUnmounted(() => listen(false));
</script>

<template>
  <div ref="root" class="roomQueue">
    <span v-if="queue.pictures.length" class="faces"><BotPicture v-for="({ bot, mark, isAnswering }, index) in queue.pictures" :key="bot" :bot="bot" :size="index ? 26 : 38" :mark="mark" :face="index || !isAnswering ? 'awake' : (rows.get(bot)?.face ?? 'awake')" :is-live="!index && isAnswering" /></span>
    <div class="texts">
      <p v-if="first || queue.hasMore" class="turn">
        <span v-if="first">{{ first }}</span>
        <button v-if="queue.hasMore" ref="button" type="button" class="link" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" :aria-label="`Show all ${queue.bots} bots`" @click="isOpen = !isOpen">{{ queue.hidden ? `and ${queue.hidden} more` : "Show all" }}</button>
      </p>
      <ul v-if="isOpen" ref="list" :id="id" class="queueList" tabindex="0" aria-label="Who answers">
        <li v-for="line in queue.list" :key="line.key"><BotPicture :bot="line.bot" :size="26" :mark="line.mark" /><span>{{ line.text }}</span></li>
      </ul>
      <p v-for="need in queue.needs" :key="need.text" class="need"><span class="mark" :class="need.mark" aria-hidden="true">{{ need.mark === "asks" ? "?" : "!" }}</span><span>{{ need.text }} <button v-if="need.asker !== undefined" type="button" class="link" :aria-label="`Answer ${nameOf(need.asker)}`" @click="emit('answer', need.asker)">Answer</button></span></p>
      <p class="willAnswer" role="status">{{ calls }}</p>
    </div>
  </div>
</template>
