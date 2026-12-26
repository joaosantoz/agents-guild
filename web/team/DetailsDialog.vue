<script setup lang="ts">
import { nextTick, onMounted, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import CameBack from "../CameBack.vue";
import type { Ask } from "../connection.ts";
import { unsaved } from "../unsaved-page.ts";
import { closeAtOnce } from "./close-at-once.ts";
import { conflictSince, conflictText, createDetails, type Conflict } from "./details.ts";
import { saveDetails } from "./requests.ts";

const { bot, ask } = defineProps<{ readonly bot: BotView; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();

const { name: title } = bot;
const place = String(bot.id);
// What was saved without an answer isn't unsaved anymore.
if (unsaved.names.read(place)?.text === bot.name) unsaved.names.forget(place);
if (unsaved.descriptions.read(place)?.text === bot.description) unsaved.descriptions.forget(place);
const [keptName, keptDescription] = [unsaved.names.read(place), unsaved.descriptions.read(place)];
const fields = reactive({ name: keptName?.text ?? bot.name, description: keptDescription?.text ?? bot.description });
const cameBack = reactive({ name: keptName?.at ?? null, description: keptDescription?.at ?? null });
const openedAt = Date.now();
const details = createDetails({
  bot: () => bot,
  send: (before, after, version) => saveDetails(ask, bot.id, before, after, version),
  wait: (milliseconds) => new Promise((resolve) => void setTimeout(resolve, milliseconds)),
});
const problem = ref("");
const conflict = shallowRef<Conflict | null>(keptDescription && conflictSince(keptDescription.seen, bot, keptDescription.text));
const isSending = ref(false);
const dialog = useTemplateRef("dialog");
const text = useTemplateRef("text");
const nameField = useTemplateRef("nameField");
onMounted(() => dialog.value?.showModal());

// What the user had in front of them while writing.
let { descriptionVersion, descriptionChange } = bot;
watch(() => fields.name, (name) => {
  unsaved.names.write(place, name, bot.name, null);
  cameBack.name &&= Date.now();
});
watch(() => fields.description, (description) => {
  unsaved.descriptions.write(place, description, bot.description, { descriptionVersion, descriptionChange });
  cameBack.description &&= Date.now();
});

function cancel(): void {
  unsaved.names.forget(place);
  unsaved.descriptions.forget(place);
  closeAtOnce(dialog.value);
}

function discardName(): void {
  fields.name = bot.name;
  cameBack.name = null;
  nameField.value?.focus();
}

function discardDescription(): void {
  fields.description = bot.description;
  cameBack.description = null;
  conflict.value = null;
  text.value?.focus();
}

async function save(): Promise<void> {
  isSending.value = true;
  const sent = { ...fields };
  const saved = await details.save(sent);
  isSending.value = false;
  if (saved.kind === "done" || (saved.kind === "conflict" && saved.conflict.isNameSaved)) unsaved.names.saved(place, sent.name);
  if (saved.kind === "done") {
    unsaved.descriptions.saved(place, sent.description);
    return closeAtOnce(dialog.value);
  }
  problem.value = saved.kind === "refused" ? saved.message : "";
  conflict.value = saved.kind === "conflict" ? saved.conflict : null;
  if (saved.kind !== "conflict") return;
  ({ descriptionVersion, descriptionChange } = bot);
  await nextTick();
  text.value?.focus();
}

function usePresent(): void {
  if (!conflict.value) return;
  fields.description = conflict.value.text;
  conflict.value = null;
  cameBack.description = null;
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
          <input ref="nameField" v-model.trim="fields.name" required maxlength="50" spellcheck="false" autocapitalize="off" />
        </label>
        <CameBack v-if="cameBack.name !== null && fields.name !== bot.name" :at="cameBack.name" :now="openedAt" is-of-page can-discard @discard="discardName" />
        <label class="wide">
          What it does
          <textarea ref="text" v-model.trim="fields.description" maxlength="300" rows="3"></textarea>
          <span class="details">The other bots of the project see this text.</span>
        </label>
        <CameBack v-if="cameBack.description !== null && fields.description !== bot.description" :at="cameBack.description" :now="openedAt" is-of-page can-discard @discard="discardDescription" />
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
        <button type="button" @click="cancel">Cancel</button>
        <button type="submit" class="main" :disabled="isSending">{{ conflict ? "Save mine" : "Save" }}</button>
      </div>
    </form>
  </dialog>
</template>
