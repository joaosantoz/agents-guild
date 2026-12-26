<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from "vue";
import { type PasteProblem, problemText, tryPasted } from "./pasted-address.ts";

const { origin, text, isFirst, statusOf } = defineProps<{ readonly title: string; readonly text: readonly string[]; readonly origin: string; readonly isFirst: boolean; readonly statusOf: (token: string) => Promise<number> }>();
const emit = defineEmits<{ open: [token: string] }>();

const id = useId();
const field = useTemplateRef("field");
const written = ref("");
const problem = ref<PasteProblem | null>(null);
const isOpening = ref(false);

// The field is emptied before anything else, so the token never stays in it.
async function send(address: string): Promise<void> {
  if (isOpening.value) return;
  written.value = "";
  problem.value = null;
  isOpening.value = true;
  field.value?.focus();
  const pasted = await tryPasted(address, origin, statusOf);
  if ("token" in pasted) return emit("open", pasted.token);
  isOpening.value = false;
  problem.value = pasted.problem;
}

function paste(event: ClipboardEvent): void {
  if (isOpening.value || written.value !== "") return;
  event.preventDefault();
  void send(event.clipboardData?.getData("text/plain") ?? "");
}

// The user can be writing when the server restarts, and then the focus stays there.
onMounted(() => isFirst && field.value?.focus());
</script>

<template>
  <section class="pasteAddress" :class="isFirst ? 'blank first' : 'notice'" :aria-labelledby="`${id}-title`">
    <h2 :id="`${id}-title`" class="title">{{ title }}</h2>
    <div :id="`${id}-text`" class="about"><p v-for="line in text" :key="line">{{ line }}</p></div>
    <form novalidate @submit.prevent="send(written)">
      <label :for="`${id}-field`">Address</label>
      <div>
        <input :id="`${id}-field`" ref="field" v-model="written" type="text" :readonly="isOpening" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" :aria-invalid="problem !== null" :aria-describedby="`${id}-text`" @paste="paste" @input="problem = null" />
        <button type="submit" class="main" :aria-disabled="isOpening"><span :class="{ unseen: isOpening }">Open</span><span :class="{ unseen: !isOpening }">Opening…</span></button>
      </div>
    </form>
    <p v-if="problem" class="problem" role="alert">{{ problemText(problem, origin) }}</p>
  </section>
</template>
