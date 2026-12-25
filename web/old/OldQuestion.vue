<script setup lang="ts">
import { onMounted, useTemplateRef } from "vue";
import { closeAtOnce } from "../team/close-at-once.ts";
import { noMessage, type RowText } from "./text.ts";

defineProps<{ readonly title: string; readonly row: RowText; readonly texts: readonly string[] }>();
const emit = defineEmits<{ confirm: []; close: [] }>();

const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" aria-labelledby="old-question" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="old-question">{{ title }}</h2>
    <div class="quoteOld">
      <p class="when">{{ row.when }}<template v-if="row.author"> · {{ row.author }}</template></p>
      <p class="last" :class="{ none: row.text === null }">{{ row.text ?? noMessage }}</p>
    </div>
    <p v-for="text in texts" :key="text">{{ text }}</p>
    <div class="actions">
      <button type="button" autofocus @click="closeAtOnce(dialog)">Cancel</button>
      <button type="button" class="main" @click="emit('confirm')">Continue it</button>
    </div>
  </dialog>
</template>
