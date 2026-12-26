<script setup lang="ts">
import { computed, onMounted, ref, useId, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import { readFormatted } from "../formatted/blocks.ts";
import FormattedText from "../formatted/FormattedText.vue";
import Icon from "../Icon.vue";
import { lastChoice } from "../last-choice.ts";
import { hourText } from "../list/time.ts";
import { shownPath } from "../permissions/command-text.ts";
import CommandLine from "../permissions/CommandLine.vue";
import CopyPath from "./CopyPath.vue";
import FileLines from "./FileLines.vue";
import FolderOwner from "./FolderOwner.vue";
import { type OpenedText, useFiles } from "./provided.ts";
import { rowsOf } from "./rows.ts";
import { linesText, missingLineText, otherFolderOf, partsOfPath } from "./texts.ts";

// One pane is of one opened file for as long as it lives, and only its text can be read again.
const { opened, bots } = defineProps<{ readonly opened: OpenedText; readonly bots: readonly BotView[] }>();
const emit = defineEmits<{ again: []; close: [] }>();

const { path, line } = opened.asked.file;
const { folder, name } = partsOfPath(path);
const lines = computed(() => rowsOf(opened.text).lines);
const about = computed(() => `${linesText(lines.value)} · read at ${hourText(opened.readAtMilliseconds)}`);
const other = computed(() => otherFolderOf(opened.place, opened.asked.bot.id, bots));
const shown = computed(() => other.value?.path ?? path);
const isFormat = /\.md$/i.test(name);
const canFormat = computed(() => isFormat && readFormatted(opened.text) !== null);
const isPage = /\.html?$/i.test(name);
const isOpening = ref(false);
const notOpened = ref("");
const files = useFiles();
const isAsText = ref(line !== null);
const isFormatted = computed(() => canFormat.value && !isAsText.value);
const label = computed(() => `Text of ${shown.value}`);
const ownerId = useId();
const description = computed(() => (other.value?.owner ? ownerId : undefined));
const body = useTemplateRef<{ focus: (options?: FocusOptions) => void }>("body");

async function openAsPage(): Promise<void> {
  if (!files || isOpening.value) return;
  isOpening.value = true;
  notOpened.value = "";
  const answer = await files.outside(opened.asked.bot, path);
  isOpening.value = false;
  if (answer.kind === "refused") notOpened.value = answer.message;
}

onMounted(() => lastChoice.canTakeFocus() && body.value?.focus({ preventScroll: true }));
</script>

<template>
  <aside class="file" :data-files-of="opened.asked.bot.id" :aria-label="`File ${shown}`">
    <div class="fileTop">
      <div>
        <h2>{{ name }}</h2>
        <FolderOwner v-if="other?.owner" :id="ownerId" :bot="other.bot" :text="other.owner" />
        <p v-if="other"><CommandLine :pieces="shownPath(other.path)" /> · {{ about }}</p>
        <p v-else><template v-if="folder"><span :title="opened.place.path">{{ folder }}</span> · </template>{{ about }}</p>
      </div>
      <button v-if="isPage" type="button" class="small asPage" title="Opens outside the app, in your browser" :aria-disabled="isOpening" @click="openAsPage"><span :class="{ unseen: isOpening }">Open as a page</span><span :class="{ unseen: !isOpening }">Opening…</span></button>
      <button v-if="canFormat" type="button" class="small" :aria-pressed="isAsText" @click="isAsText = !isAsText">Text</button>
      <button type="button" class="small" :disabled="opened.isReading" @click="emit('again')">Read again</button>
      <CopyPath :path="shown" />
      <button type="button" class="round" aria-label="Close the file" title="Close the file" @click="emit('close')"><Icon name="close" /></button>
    </div>
    <p v-if="notOpened" class="fileNotice problem" role="alert">{{ notOpened }}</p>
    <p v-if="opened.problem" class="fileNotice problem" role="alert">{{ opened.problem }}</p>
    <p v-if="line !== null && line > lines" class="fileNotice">{{ missingLineText(lines, line) }}</p>
    <p v-if="isFormat && !canFormat" class="fileNotice isQuiet">This file is too long to format, so it is shown as text.</p>
    <div v-if="!opened.text" ref="body" class="fileBody" tabindex="0" role="region" :aria-label="label" :aria-describedby="description"><p class="fileNotice">This file is empty.</p></div>
    <div v-else-if="isFormatted" ref="body" class="fileBody" tabindex="0" role="region" :aria-label="label" :aria-describedby="description"><FormattedText :text="opened.text" :prefixes="[]" :labels="new Map()" /></div>
    <FileLines v-else ref="body" :text="opened.text" :wanted="line" :label="label" :aria-describedby="description" />
  </aside>
</template>
