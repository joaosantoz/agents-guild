<script setup lang="ts">
import { ref } from "vue";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import { useSentImages } from "./provided.ts";
import type { SentFile } from "./sent-files.ts";
import { deletionText } from "./shown.ts";

const { file } = defineProps<{ readonly file: SentFile }>();
const emit = defineEmits<{ close: []; removed: [] }>();

const { files } = useSentImages();
const isSending = ref(false);
const refusal = ref<string | null>(null);

async function remove(): Promise<void> {
  if (isSending.value) return;
  isSending.value = true;
  refusal.value = null;
  const answer = await files.remove(file.id);
  isSending.value = false;
  if (answer.refusal === null) emit("removed");
  else refusal.value = answer.refusal;
}
</script>

<template>
  <ConfirmDialog title="Delete this file?" :warning="null" :text="deletionText(file.whose)" action="Delete" :refusal="refusal" :is-sending="isSending" @confirm="remove" @close="emit('close')" />
</template>
