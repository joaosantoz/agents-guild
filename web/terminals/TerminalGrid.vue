<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { layouts, nextTerminalOf, panelOf, type Layout, type OpenTerminal } from "./open.ts";
import TerminalPane from "./TerminalPane.vue";

const { terminals, agents, bots, rows } = defineProps<{ readonly terminals: readonly OpenTerminal[]; readonly layout: Layout; readonly token: string; readonly ask: Ask; readonly agents: readonly AgentView[]; readonly bots: readonly BotView[]; readonly rows: readonly AgentRow[]; readonly other: AgentRow | null }>();
const emit = defineEmits<{ close: [key: string]; layout: [layout: Layout]; replace: [key: string, next: OpenTerminal]; open: [row: AgentRow] }>();
const panes = useTemplateRef("panes");

const agentOf = ({ address, createdAtMilliseconds }: OpenTerminal) => agents.find((agent) => agent.address === address && agent.createdAtMilliseconds === createdAtMilliseconds);

const titleOf = ({ bot, title }: OpenTerminal) => bots.find(({ id }) => id === bot)?.name ?? title;

function focus(key: string): void {
  const target = terminals.find((terminal) => terminal.key === key);
  if (target) panes.value?.find((pane) => pane?.isOf(target))?.focus();
}
// The terminal that had the focus last. If it closed, the first one.
let last: string | null = null;
const keep = (key: string) => (last = key);
const focusLast = () => focus(terminals.find(({ key }) => key === last)?.key ?? terminals[0]?.key ?? "");
defineExpose({ focus, focusLast });

async function goOn(key: string, next: OpenTerminal): Promise<void> {
  emit("replace", key, next);
  await nextTick();
  panes.value?.find((pane) => pane?.isOf(next))?.focus();
}
</script>

<template>
  <section class="terminals" aria-label="Terminals">
    <div class="grid" :class="`of-${layout}`">
      <TerminalPane v-for="(terminal, index) in terminals" ref="panes" :key="terminal.key" :target="terminal" :title="titleOf(terminal)" :token="token" :ask="ask" :bots="bots" :agent="agentOf(terminal)" :next="nextTerminalOf(terminal, bots, rows)" @go-on="(next) => goOn(terminal.key, next)" @focusin="keep(terminal.key)" @close="$emit('close', terminal.key)">
        <div v-if="index === 0" class="layouts" role="group" aria-label="How many terminals">
          <button v-if="other" type="button" class="cut" :title="titleOf(panelOf(other, bots))" @click="$emit('open', other)">Open {{ titleOf(panelOf(other, bots)) }}</button>
          <button v-for="choice in layouts" :key="choice" type="button" :aria-pressed="layout === choice" @click="$emit('layout', choice)">{{ choice }}</button>
        </div>
      </TerminalPane>
    </div>
    <div class="atCorner"><slot /></div>
  </section>
</template>
