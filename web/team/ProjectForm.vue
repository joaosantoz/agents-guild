<script setup lang="ts">
import { reactive, ref } from "vue";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import { createProject } from "./requests.ts";

const { ask } = defineProps<{ readonly ask: Ask }>();
const emit = defineEmits<{ created: [project: number, isLastChoice: boolean]; close: [] }>();

const fields = reactive({ name: "", cardPrefix: "" });
const problem = ref("");
const isSending = ref(false);

async function send(): Promise<void> {
  const isLast = lastChoice.hold();
  isSending.value = true;
  const sent = await createProject(ask, { ...fields });
  isSending.value = false;
  problem.value = sent.kind === "refused" ? sent.refusal.message : "";
  if (sent.kind === "done") emit("created", sent.answer.id, isLast());
}
</script>

<template>
  <form aria-label="New project" @submit.prevent="send">
    <fieldset :disabled="isSending">
      <label>
        Project
        <input v-model.trim="fields.name" required maxlength="100" spellcheck="false" />
      </label>
      <label>
        Prefix of its cards
        <input v-model.trim="fields.cardPrefix" required maxlength="100" spellcheck="false" autocapitalize="characters" />
      </label>
    </fieldset>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="actions">
      <button type="submit" :disabled="isSending">Create project</button>
      <button type="button" :disabled="isSending" @click="emit('close')">Cancel</button>
    </div>
  </form>
</template>
