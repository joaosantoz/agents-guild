<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import MenuButton from "../list/MenuButton.vue";
import { notArchivedOf } from "../team/archived.ts";
import ChangeLine from "../team/ChangeLine.vue";
import { leadChangeText } from "../team/changes.ts";
import { chooseLead, undoChange } from "../team/requests.ts";
import { createUndo } from "../team/undo.ts";
import { createLeadChoice } from "./lead.ts";
import { belowOf } from "./tree.ts";

const { bot, bots, now, ask } = defineProps<{ readonly bot: BotView; readonly bots: readonly BotView[]; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();

// No bot has this number.
const user = 0;
const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));
const row = useTemplateRef("row");
const choice = createLeadChoice({ send: (request) => chooseLead(ask, bot.id, request), saved: () => bot.lead, wait, cell: shallowRef });
const undoing = createUndo({ send: (id, version) => undoChange(ask, id, version), version: () => bot.lead.version, lookAt: "the choice", wait, cell: shallowRef });
const own = computed(() => notArchivedOf(bots).filter(({ project }) => project === bot.project));
const items = computed(() => {
  const below = belowOf(bot.id, own.value);
  return [{ id: user, text: "You" }, ...own.value.filter(({ id }) => !below.has(id)).map(({ id, name }) => ({ id, text: name }))];
});
const chosen = computed(() => choice.shown() ?? user);
const chosenName = computed(() => own.value.find(({ id }) => id === chosen.value)?.name ?? "You");
const led = computed(() => own.value.filter(({ lead }) => lead.bot === bot.id).map(({ name }) => name).join(", "));

function choose(id: number | string): void {
  if (id !== chosen.value || bot.lead.removed !== null) void choice.choose(id === user ? null : Number(id));
}
</script>

<template>
  <h3>In the team</h3>
  <dl ref="row" class="part facts">
    <div class="modelRow leadRow">
      <dt class="hidden">Answers to</dt>
      <dd>
        <MenuButton button-class="modelButton" :label="`Answers to ${chosenName}. Choose who ${bot.name} answers to…`" :items="items" :chosen="chosen" :is-locked="!isConnected || undoing.isSlow.value" @choose="choose"><span>Answers to</span><span class="used">{{ chosenName }}</span><Icon name="down" /></MenuButton>
        <p v-if="choice.problem.value" class="problem" role="alert">{{ choice.problem.value }}</p>
      </dd>
    </div>
    <div v-if="led"><dt>Leads</dt><dd>{{ led }}</dd></div>
  </dl>
  <ChangeLine :change="bot.leadChange && leadChangeText(bot.leadChange, bot.id, now)" :of="`who ${bot.name} answers to`" :problem="undoing.problem.value" :is-locked="!isConnected || undoing.isSlow.value" :undo="undoing.undo" :next="() => row?.querySelector('button')" />
</template>
