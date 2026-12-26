<script setup lang="ts">
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { type Anchor, useFiles } from "../files/provided.ts";
import { opensOutside } from "../files/texts.ts";
import { lastChoice } from "../last-choice.ts";
import MessageBox from "../messages/MessageBox.vue";
import { terminalAt, type Target } from "./browser.ts";
import { readableKeys } from "./keys.ts";
import { followTerminal, type Link, type LinkStatus } from "./link.ts";
import { ownerOf } from "./folder-owner.ts";
import type { NamedCells } from "./named-cell.ts";
import type { NextTerminal, OpenTerminal } from "./open.ts";
import { followPointer } from "./pointed.ts";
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
const pane = useTemplateRef("pane");
const marks = ref<readonly { readonly top: string; readonly left: string; readonly width: string }[]>([]);
const files = useFiles();
let link: Link | null = null;
let release = () => {};
let focus = () => {};

defineExpose({ isOf: ({ address, createdAtMilliseconds }: Target) => target.address === address && target.createdAtMilliseconds === createdAtMilliseconds, focus: () => focus() });

// A path that isn't whole begins in the folder of the bot of this terminal. Without that bot, a whole one is asked from the bot that has it,
// because the server looks only in the folders of one project. The folders of the configuration are the same from any bot.
const writerOf = (path: string): BotView | undefined => bots.find(({ address }) => address === target.address) ?? (path.startsWith("/") ? (ownerOf(path, bots) ?? bots[0]) : undefined);

const isMarked = ({ named }: NamedCells): boolean => named.kind === "address" || (opensOutside(named.file.path) && writerOf(named.file.path) !== undefined);

function mark(rectangles: readonly DOMRect[]): void {
  const around = pane.value?.getBoundingClientRect();
  marks.value = around ? rectangles.map(({ left, bottom, width }) => ({ top: `${bottom - around.top - 2}px`, left: `${left - around.left}px`, width: `${width}px` })) : [];
}

function open({ named }: NamedCells, anchor: Anchor): void {
  if (named.kind === "address") return void window.open(named.href, "_blank", "noopener,noreferrer");
  const writer = writerOf(named.file.path);
  anchorHere = anchor;
  if (writer) void files?.openOutside({ bot: { id: writer.id, name: writer.name }, file: named.file, anchor, among: [] });
}

// The box can be of another terminal, or of the page.
let anchorHere: Anchor | null = null;
function leave(): void {
  if (anchorHere && files?.isFor(anchorHere)) files.forget();
  anchorHere = null;
}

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
  const observer = new ResizeObserver(() => fit.fit());
  observer.observe(element);
  const stopPointer = followPointer({ terminal, element, isMarked, mark, open, leave });
  focus = () => terminal.focus();
  if (lastChoice.canTakeFocus()) focus();
  release = () => {
    stopPointer();
    observer.disconnect();
    link?.stop();
    terminal.dispose();
  };
});
onUnmounted(() => release());
</script>

<template>
  <article ref="pane" class="terminal">
    <header>
      <h3 :title="title">{{ title }}</h3>
      <p role="status" class="details" :title="texts[status]">{{ texts[status] }}</p>
      <button v-if="status === 'detached'" type="button" @click="link?.reconnect()">Reconnect</button>
      <button v-if="status === 'finished' && next" type="button" class="next" :aria-label="`Go to new terminal of ${next.bot}`" @click="$emit('goOn', next.terminal)">Go to new terminal</button>
      <slot />
      <button type="button" :aria-label="`Close the panel of ${title}`" @click="$emit('close')">Close</button>
    </header>
    <div ref="screen" class="screen" />
    <span v-for="(place, index) in marks" :key="index" class="terminalMark" :style="place" aria-hidden="true" />
    <p v-if="notSent" role="alert" class="notSent">
      <span>Not sent: {{ readableKeys(notSent) }}. Keys typed just before may still arrive.</span>
      <button type="button" @click="notSent = ''">Dismiss</button>
    </p>
    <MessageBox :ask="ask" :target="target" :bots="bots" :agent="agent" />
  </article>
</template>
