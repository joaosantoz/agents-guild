<script setup lang="ts">
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import MessageBox from "../messages/MessageBox.vue";
import { terminalAt, type Target } from "./browser.ts";
import { readableKeys } from "./keys.ts";
import { followTerminal, type Link, type LinkStatus } from "./link.ts";
import type { NextTerminal, OpenTerminal } from "./open.ts";
import { documentWithStyleNonce } from "./styled.ts";

const { target, token, title, ask, bots, next, agent = undefined } = defineProps<{ readonly target: Target; readonly token: string; readonly title: string; readonly ask: Ask; readonly bots: readonly BotView[]; readonly next: NextTerminal | null; readonly agent?: AgentView | undefined }>();
defineEmits<{ close: []; goOn: [next: OpenTerminal] }>();

const texts: Readonly<Record<LinkStatus, string>> = {
  connecting: "Connecting. Keys are not sent yet",
  connected: "",
  reconnecting: "Not connected. Keys are not sent",
  finished: "This terminal has finished",
  detached: "Detached. The agent keeps running",
  refused: "This address isn't valid any more",
};

const screen = useTemplateRef("screen");
const status = ref<LinkStatus>("connecting");
const notSent = ref("");
let link: Link | null = null;
let release = () => {};
let focus = () => {};

defineExpose({ isOf: ({ address, createdAtMilliseconds }: Target) => target.address === address && target.createdAtMilliseconds === createdAtMilliseconds, focus: () => focus() });

onMounted(() => {
  const element = screen.value;
  if (!element) return;
  const terminal = new Terminal({ scrollback: 1000, fontSize: 13, fontFamily: "ui-monospace, Menlo, monospace", documentOverride: documentWithStyleNonce(document) });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  fit.fit();
  link = followTerminal({
    ...terminalAt(location, token, target),
    size: () => ({ columns: terminal.cols, rows: terminal.rows }),
    onReset: () => terminal.reset(),
    onNotSent: (keys) => (notSent.value = `${notSent.value}${keys}`.slice(-200)),
    onBytes: (bytes) => terminal.write(bytes),
    onStatus: (now) => (status.value = now),
  });
  terminal.onData((data) => link?.type(data));
  terminal.onResize(({ cols, rows }) => link?.resize({ columns: cols, rows }));
  // A pane that is hidden has no size, and its program would get a terminal of two columns.
  const observer = new ResizeObserver(() => element.clientWidth && fit.fit());
  observer.observe(element);
  focus = () => terminal.focus();
  if (lastChoice.canTakeFocus()) focus();
  release = () => {
    observer.disconnect();
    link?.stop();
    terminal.dispose();
  };
});
onUnmounted(() => release());
</script>

<template>
  <article class="terminal">
    <header>
      <h3 :title="title">{{ title }}</h3>
      <p role="status" class="details" :title="texts[status]">{{ texts[status] }}</p>
      <button v-if="status === 'detached'" type="button" @click="link?.reconnect()">Reconnect</button>
      <button v-if="status === 'finished' && next" type="button" class="next" :aria-label="`Go to new terminal of ${next.bot}`" @click="$emit('goOn', next.terminal)">Go to new terminal</button>
      <slot />
      <button type="button" :aria-label="`Close the panel of ${title}`" @click="$emit('close')">Close</button>
    </header>
    <div ref="screen" class="screen" />
    <p v-if="notSent" role="alert" class="notSent">
      <span>Not sent: {{ readableKeys(notSent) }}. Keys typed just before may still arrive.</span>
      <button type="button" @click="notSent = ''">Dismiss</button>
    </p>
    <MessageBox :ask="ask" :target="target" :bots="bots" :agent="agent" />
  </article>
</template>
