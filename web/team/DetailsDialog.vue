<script setup lang="ts">
import { onMounted, reactive, ref, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { saveDetails } from "./requests.ts";
import { closeAtOnce } from "./close-at-once.ts";

const { bot, ask } = defineProps<{ readonly bot: BotView; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();

const before = { name: bot.name, description: bot.description };
const fields = reactive({ ...before });
const problem = ref("");
const isSending = ref(false);
const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.showModal());

async function save(): Promise<void> {
  isSending.value = true;
  const sent = await saveDetails(ask, bot.id, before, { ...fields });
  isSending.value = false;
  problem.value = sent.kind === "refused" ? sent.refusal.message : "";
  if (sent.kind === "done") closeAtOnce(dialog.value);
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="details-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="details-title">Edit {{ before.name }}</h2>
    <form @submit.prevent="save">
      <fieldset :disabled="isSending">
        <label class="wide">
          Name
          <input v-model.trim="fields.name" required maxlength="50" spellcheck="false" autocapitalize="off" />
        </label>
        <label class="wide">
          What it does
          <textarea v-model.trim="fields.description" maxlength="300" rows="3"></textarea>
          <span class="details">The other bots of the project see this text.</span>
        </label>
      </fieldset>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <div class="actions">
        <button type="button" @click="closeAtOnce(dialog)">Cancel</button>
        <button type="submit" class="main" :disabled="isSending">Save</button>
      </div>
    </form>
  </dialog>
</template>
