<script setup lang="ts">
import { computed } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { BotRow } from "../list/bot-row.ts";
import ChartBot from "./ChartBot.vue";
import { type Branch, columnsOf, leadersIn, othersIn } from "./tree.ts";

// "lead" is null for the bots that answer to the user.
const { branches, lead, isTree } = defineProps<{ readonly branches: readonly Branch<BotView>[]; readonly lead: string | null; readonly rowOf: (bot: number) => BotRow | undefined; readonly isTree: boolean }>();
const emit = defineEmits<{ open: [bot: number] }>();

const alone = computed(() => (isTree ? leadersIn(branches) : branches));
const together = computed(() => (isTree ? othersIn(branches) : []));
const columns = computed(() => columnsOf(branches, lead === null));
</script>

<template>
  <!-- Safari forgets that a list without its signs is a list. -->
  <ul role="list" :aria-label="`Answers to ${lead ?? 'you'}`">
    <li v-for="{ bot, below } in alone" :key="bot.id">
      <ChartBot v-if="rowOf(bot.id)" :bot="bot" :row="rowOf(bot.id)!" :is-tree="isTree" @open="emit('open', bot.id)" />
      <ChartBranch v-if="below.length" :branches="below" :lead="bot.name" :row-of="rowOf" :is-tree="isTree" @open="(id) => emit('open', id)" />
    </li>
    <li v-if="together.length" role="none">
      <div class="together" :class="{ isRow: columns > 1 }" :style="{ gridTemplateColumns: `repeat(${columns}, 84px)` }">
        <div v-for="{ bot } in together" :key="bot.id" role="listitem"><ChartBot v-if="rowOf(bot.id)" :bot="bot" :row="rowOf(bot.id)!" is-tree @open="emit('open', bot.id)" /></div>
      </div>
    </li>
  </ul>
</template>
