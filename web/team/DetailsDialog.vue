<script setup lang="ts">
import { nextTick, onMounted, reactive, ref, shallowRef, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { closeAtOnce } from "./close-at-once.ts";
import { conflictText, createDetails, type Conflict } from "./details.ts";
import { saveDetails } from "./requests.ts";

const { bot, ask } = defineProps<{ readonly bot: BotView; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();

const { name: title } = bot;
const fields = reactive({ name: bot.name, description: bot.description });
const details = createDetails({
  bot: () => bot,
  send: (before, after, version) => saveDetails(ask, bot.id, before, after, version),
  wait: (milliseconds) => new Promise((resolve) => void setTimeout(resolve, milliseconds)),
});
const problem = ref("");
const conflict = shallowRef<Conflict | null>(null);
const isSending = ref(false);
const dialog = useTemplateRef("dialog");
const text = useTemplateRef("text");
onMounted(() => dialog.value?.showModal());

async function save(): Promise<void> {
  isSending.value = true;
  const saved = await details.save({ ...fields });
  isSending.value = false;
  if (saved.kind === "done") return closeAtOnce(dialog.value);
  problem.value = saved.kind === "refused" ? saved.message : "";
  conflict.value = saved.kind === "conflict" ? saved.conflict : null;
  if (saved.kind !== "conflict") return;
  await nextTick();
  text.value?.focus();
}

function usePresent(): void {
  if (!conflict.value) return;
  fields.description = conflict.value.text;
  conflict.value = null;
  text.value?.focus();
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="details-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="details-title">Edit {{ title }}</h2>
    <form @submit.prevent="save">
      <fieldset :disabled="isSending">
        <label class="wide">
          Name
          <input v-model.trim="fields.name" required maxlength="50" spellcheck="false" autocapitalize="off" />
        </label>
        <label class="wide">
          What it does
          <textarea ref="text" v-model.trim="fields.description" maxlength="300" rows="3"></textarea>
          <span class="details">The other bots of the project see this text.</span>
        </label>
        <!-- A new element for each text, so a screen reader says the same message again. -->
        <div v-if="conflict" :key="conflict.text" class="conflict">
          <p class="problem" role="alert">{{ conflictText(conflict) }}</p>
          <p class="details">{{ conflict.text ? "Now it says:" : "Now it is empty." }}</p>
          <p v-if="conflict.text" class="details presentText">{{ conflict.text }}</p>
          <button type="button" class="link" @click="usePresent">Use this one</button>
        </div>
      </fieldset>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <div class="actions">
        <button type="button" @click="closeAtOnce(dialog)">Cancel</button>
        <button type="submit" class="main" :disabled="isSending">{{ conflict ? "Save mine" : "Save" }}</button>
      </div>
    </form>
  </dialog>
</template>
