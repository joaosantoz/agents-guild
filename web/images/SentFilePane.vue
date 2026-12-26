<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import FileLines from "../files/FileLines.vue";
import type { OpenedSentText } from "../files/provided.ts";
import { rowsOf } from "../files/rows.ts";
import { linesText } from "../files/texts.ts";
import { readFormatted } from "../formatted/blocks.ts";
import FormattedText from "../formatted/FormattedText.vue";
import Icon from "../Icon.vue";
import { lastChoice } from "../last-choice.ts";
import { hourText } from "../list/time.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import { useSentImages } from "./provided.ts";
import { deletionText } from "./shown.ts";

// One pane is of one opened file for as long as it lives, and the saved copy never changes.
const { opened } = defineProps<{ readonly opened: OpenedSentText }>();
const emit = defineEmits<{ close: []; removed: [] }>();

const { file, text } = opened;
const { files } = useSentImages();
const about = `You sent it at ${hourText(file.atMilliseconds)} · ${linesText(rowsOf(text).lines)}`;
const isFormat = /\.md$/i.test(file.name);
const canFormat = isFormat && readFormatted(text) !== null;
const isAsText = ref(false);
const isFormatted = computed(() => canFormat && !isAsText.value);
const question = shallowRef<{ readonly isSending: boolean; readonly refusal: string | null } | null>(null);
const label = `Text of ${file.name}`;
const body = useTemplateRef<{ focus: (options?: FocusOptions) => void }>("body");

async function remove(): Promise<void> {
  if (!question.value || question.value.isSending) return;
  question.value = { isSending: true, refusal: null };
  const { refusal } = await files.remove(file.id);
  if (refusal === null) return emit("removed");
  if (question.value) question.value = { isSending: false, refusal };
}

onMounted(() => lastChoice.canTakeFocus() && body.value?.focus({ preventScroll: true }));
</script>

<template>
  <aside class="file" :aria-label="`File ${file.name}`">
    <div class="fileTop">
      <div>
        <h2>{{ file.name }}</h2>
        <p>{{ about }}</p>
      </div>
      <button v-if="canFormat" type="button" class="small" :aria-pressed="isAsText" @click="isAsText = !isAsText">Text</button>
      <button type="button" class="small" @click="question = { isSending: false, refusal: null }">Delete…</button>
      <button type="button" class="round" aria-label="Close the file" title="Close the file" @click="emit('close')"><Icon name="close" /></button>
    </div>
    <p v-if="isFormat && !canFormat" class="fileNotice isQuiet">This file is too long to format, so it is shown as text.</p>
    <div v-if="isFormatted" ref="body" class="fileBody" tabindex="0" role="region" :aria-label="label"><FormattedText :text="text" :prefixes="[]" :labels="new Map()" /></div>
    <FileLines v-else ref="body" :text="text" :wanted="null" :label="label" />
    <ConfirmDialog v-if="question" title="Delete this file?" :warning="null" :text="deletionText(file.whose)" action="Delete" :refusal="question.refusal" :is-sending="question.isSending" @confirm="remove" @close="question = null" />
  </aside>
</template>
