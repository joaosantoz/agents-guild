<script setup lang="ts">
import { layouts, type Layout, type OpenTerminal } from "./open.ts";
import TerminalPane from "./TerminalPane.vue";

defineProps<{ readonly terminals: readonly OpenTerminal[]; readonly layout: Layout; readonly token: string }>();
defineEmits<{ close: [key: string]; layout: [layout: Layout] }>();
</script>

<template>
  <section class="terminals">
    <div class="layouts">
      <h2>Terminals</h2>
      <button v-for="choice in layouts" :key="choice" type="button" :aria-pressed="layout === choice" @click="$emit('layout', choice)">{{ choice }}</button>
    </div>
    <div class="grid" :class="`of-${layout}`">
      <TerminalPane v-for="terminal in terminals" :key="terminal.key" :target="terminal" :title="terminal.title" :token="token" @close="$emit('close', terminal.key)" />
    </div>
  </section>
</template>
