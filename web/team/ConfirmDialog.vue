<script setup lang="ts">
import { onMounted, useTemplateRef } from "vue";

defineProps<{ readonly title: string; readonly warning: string | null; readonly text: string; readonly action: string; readonly back?: string | undefined; readonly refusal: string | null; readonly isSending: boolean }>();
const emit = defineEmits<{ confirm: []; close: [] }>();

const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" aria-labelledby="confirm-title" @close="emit('close')">
    <h2 id="confirm-title">{{ title }}</h2>
    <p v-if="refusal" class="problem" role="alert">{{ refusal }}</p>
    <p v-if="warning" class="problem">{{ warning }}</p>
    <p>{{ text }}</p>
    <div class="actions">
      <button type="button" autofocus @click="dialog?.close()">{{ back ?? "Cancel" }}</button>
      <button type="button" class="danger" :disabled="isSending" @click="emit('confirm')">{{ action }}</button>
    </div>
  </dialog>
</template>
