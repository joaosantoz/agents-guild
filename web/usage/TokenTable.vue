<script setup lang="ts">
import { onBeforeUpdate, onUpdated, useTemplateRef } from "vue";
import { useColors } from "../bots/looks.ts";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import type { UsageTable } from "./table.ts";
import TokenCells from "./TokenCells.vue";

defineProps<{ readonly table: UsageTable; readonly removed: ReadonlySet<number> }>();

const columns = ["Bot", "Input", "Output", "Cached", "Total"];
const colorOf = useColors();
const area = useTemplateRef("area");
const opened = defineModel<ReadonlySet<number>>("opened", { required: true });
let focused: HTMLElement | null = null;

function toggle(bot: number): void {
  const next = new Set(opened.value);
  if (!next.delete(bot)) next.add(bot);
  opened.value = next;
}

// A row that changes its place loses the focus.
onBeforeUpdate(() => {
  const active = document.activeElement;
  focused = active instanceof HTMLElement && area.value?.contains(active) ? active : null;
});
onUpdated(() => {
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
});
</script>

<template>
  <table ref="area" class="numbers" role="table" aria-label="Tokens of each bot">
    <thead role="rowgroup">
      <tr role="row">
        <th v-for="column in columns" :key="column" role="columnheader" scope="col">{{ column }}</th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr role="row" class="team">
        <th role="rowheader" scope="row">
          <span class="name">Team</span>
          <p v-if="table.teamNote" class="details">{{ table.teamNote }}</p>
        </th>
        <TokenCells :cells="table.team" />
      </tr>
      <template v-for="row in table.rows" :key="row.bot">
        <tr role="row" :class="{ gone: removed.has(row.bot), isOpen: opened.has(row.bot) }" :style="{ '--bot': colorOf(row.bot) }">
          <th role="rowheader" scope="row">
            <div class="bot">
              <span v-if="removed.has(row.bot)" class="gonePicture" aria-hidden="true"></span>
              <BotPicture v-else :bot="row.bot" :size="30" />
              <div>
                <button v-if="row.models.length" type="button" class="name opener" :aria-expanded="opened.has(row.bot)" @click="toggle(row.bot)"><span>{{ row.name }}</span><Icon name="forward" /></button>
                <span v-else class="name">{{ row.name }}</span>
                <p v-for="note in row.notes" :key="note" class="details">{{ note }}</p>
                <p v-if="row.readAt" class="details review">{{ row.readAt }}</p>
                <span v-if="row.part !== null" class="bar" aria-hidden="true"><span :style="{ width: `${row.part}%` }"></span></span>
              </div>
            </div>
          </th>
          <TokenCells :cells="row.cells" />
        </tr>
        <template v-if="opened.has(row.bot)">
          <tr v-for="{ model, cells } in row.models" :key="model" role="row" class="model">
            <th role="rowheader" scope="row">{{ model }}</th>
            <TokenCells :cells="cells" />
          </tr>
        </template>
      </template>
    </tbody>
  </table>
</template>
