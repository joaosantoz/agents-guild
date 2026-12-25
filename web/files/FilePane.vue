<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue";
import { readFormatted } from "../formatted/blocks.ts";
import FormattedText from "../formatted/FormattedText.vue";
import Icon from "../Icon.vue";
import { lastChoice } from "../last-choice.ts";
import { hourText } from "../list/time.ts";
import CopyPath from "./CopyPath.vue";
import FileLines from "./FileLines.vue";
import type { OpenedText } from "./provided.ts";
import { rowsOf } from "./rows.ts";
import { linesText, missingLineText, partsOfPath } from "./texts.ts";

// One pane is of one opened file for as long as it lives, and only its text can be read again.
const { opened } = defineProps<{ readonly opened: OpenedText }>();
const emit = defineEmits<{ again: []; close: [] }>();

const { path, line } = opened.asked.file;
const { folder, name } = partsOfPath(path);
const lines = computed(() => rowsOf(opened.text).lines);
const about = computed(() => [folder, linesText(lines.value), `read at ${hourText(opened.readAtMilliseconds)}`].filter(Boolean).join(" · "));
const isFormat = /\.md$/i.test(name);
const canFormat = computed(() => isFormat && readFormatted(opened.text) !== null);
const isAsText = ref(line !== null);
const isFormatted = computed(() => canFormat.value && !isAsText.value);
const label = `Text of ${path}`;
const body = useTemplateRef<{ focus: (options?: FocusOptions) => void }>("body");

onMounted(() => lastChoice.canTakeFocus() && body.value?.focus({ preventScroll: true }));
</script>

<template>
  <aside class="file" :aria-label="`File ${path}`">
    <div class="fileTop">
      <div>
        <h2>{{ name }}</h2>
        <p>{{ about }}</p>
      </div>
      <button v-if="canFormat" type="button" class="small" :aria-pressed="isAsText" @click="isAsText = !isAsText">Text</button>
      <button type="button" class="small" :disabled="opened.isReading" @click="emit('again')">Read again</button>
      <CopyPath :path="path" />
      <button type="button" class="round" aria-label="Close the file" title="Close the file" @click="emit('close')"><Icon name="close" /></button>
    </div>
    <p v-if="opened.problem" class="fileNotice problem" role="alert">{{ opened.problem }}</p>
    <p v-if="line !== null && line > lines" class="fileNotice">{{ missingLineText(lines, line) }}</p>
    <p v-if="isFormat && !canFormat" class="fileNotice isQuiet">This file is too long to format, so it is shown as text.</p>
    <div v-if="!opened.text" ref="body" class="fileBody" tabindex="0" role="region" :aria-label="label"><p class="fileNotice">This file is empty.</p></div>
    <div v-else-if="isFormatted" ref="body" class="fileBody" tabindex="0" role="region" :aria-label="label"><FormattedText :text="opened.text" :prefixes="[]" :labels="new Map()" /></div>
    <FileLines v-else ref="body" :text="opened.text" :wanted="line" :label="label" />
  </aside>
</template>
