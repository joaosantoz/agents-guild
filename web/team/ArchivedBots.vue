<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { archivedCount, archivedText, lastArchivedFirst } from "./archive.ts";
import { useArchiving, waitingOf } from "./archiving.ts";
import BringBack from "./BringBack.vue";

const { bots, rowOf, now, ask } = defineProps<{ readonly bots: readonly BotView[]; readonly rowOf: (bot: number) => BotRow | undefined; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();
const emit = defineEmits<{ open: [bot: number] }>();

const list = useId();
const root = useTemplateRef("root");
const isOpen = ref(false);
const { failed } = useArchiving();
const archived = computed(() => lastArchivedFirst(bots));
const openCards = shallowRef<ReadonlyMap<number, number>>(new Map());
let reads = 0;

watch([isOpen, () => archived.value.map(({ id }) => id).join(" ")], async () => {
  if (!isOpen.value) return;
  reads += 1;
  const own = reads;
  const read = await Promise.all(archived.value.map(async ({ id }) => [id, (await waitingOf(ask, id))?.cards.length ?? 0] as const));
  if (own === reads) openCards.value = new Map(read);
});

// A row that leaves with the focus gives it to the one that comes to its place, or to the last one, and then to the page.
watch(archived, async (_, before) => {
  const around = root.value;
  const page = around?.parentElement;
  const at = [...(around?.querySelectorAll(".archivedRow") ?? [])].findIndex((one) => one.contains(document.activeElement));
  const bot = before[at]?.id;
  await nextTick();
  if (bot === undefined || archived.value.some(({ id }) => id === bot)) return;
  const buttons = [...(root.value?.querySelectorAll<HTMLElement>(".archivedRow > button") ?? [])];
  const next = buttons[at] ?? buttons.at(-1) ?? page?.querySelector<HTMLElement>(".chart");
  next?.focus();
});
</script>

<template>
  <div v-if="archived.length" ref="root" class="archivedBots">
    <button type="button" class="archivedLine" :aria-expanded="isOpen" :aria-controls="list" @click="isOpen = !isOpen"><span>{{ archivedCount(archived.length) }}</span><Icon :name="isOpen ? 'down' : 'forward'" /></button>
    <ul v-if="isOpen" :id="list" role="list" aria-label="Archived bots">
      <li v-for="bot in archived" :key="bot.id" class="archivedRow">
        <BotPicture :bot="bot.id" :size="38" :mark="null" :face="rowOf(bot.id)?.face ?? 'off'" />
        <span class="who">
          <button type="button" class="link name" @click="emit('open', bot.id)">{{ bot.name }}</button>
          <span class="when">{{ archivedText(bot.archivedAtMilliseconds!, now, openCards.get(bot.id) ?? null) }}</span>
        </span>
        <BringBack :bot="bot.id" :name="bot.name" :is-connected="isConnected" />
        <p v-if="failed.get(bot.id)" class="problem" role="alert">{{ failed.get(bot.id) }}</p>
      </li>
    </ul>
  </div>
</template>
