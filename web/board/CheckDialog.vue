<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from "vue";
import type { CheckAnswer } from "../../contract/checks.ts";
import { mostMinutes } from "./check-text.ts";
import CommandBox from "./CommandBox.vue";
import type { BoardModel } from "./model.ts";
import { afterRefusal } from "./saved-check.ts";
import { closeAtOnce } from "../team/close-at-once.ts";

const { model, opened, cardKey, bot, isSending } = defineProps<{ readonly model: BoardModel; readonly opened: CheckAnswer; readonly cardKey: string; readonly bot: string; readonly isSending: boolean }>();
const emit = defineEmits<{ close: [] }>();

const dialog = useTemplateRef("dialog");
const field = useTemplateRef("field");
const dataBox = useTemplateRef("dataBox");
const seen = shallowRef(opened);
let isSeen = true;
onUnmounted(() => (isSeen = false));
const command = ref(opened.check?.command ?? "");
const isTeamDataConfirmed = ref(false);
const allowsWorktree = ref(opened.check?.allowsWorktree ?? false);
const canAllowWorktree = computed(() => seen.value.place.kind === "folder" && seen.value.place.isRepository);
const problem = ref("");
const nowOnCard = ref<string | null>(null);
const action = computed(() => (seen.value.check && seen.value.check.state !== "ready" ? "Confirm Check" : "Save Check"));

async function save(): Promise<void> {
  const { check, place } = seen.value;
  if (isSending) return;
  if (!command.value.trim()) return field.value?.focus();
  if (place.kind === "folder" && place.touchesTeamData && !isTeamDataConfirmed.value) return dataBox.value?.focus();
  problem.value = "";
  const sent = await model.saveCheck({ command: command.value, folderIdentity: place.kind === "folder" ? place.identity : "", seen: check?.id ?? null, isTeamDataConfirmed: isTeamDataConfirmed.value, allowsWorktree: canAllowWorktree.value && allowsWorktree.value }, () => isSeen);
  if (!sent || !isSeen) return;
  if (sent.kind === "done") return closeAtOnce(dialog.value);
  const reading = model.opened.value?.check;
  const next = afterRefusal(sent, seen.value, reading?.kind === "read" ? reading : null);
  if (next.isOtherFolder) isTeamDataConfirmed.value = false;
  problem.value = next.problem;
  nowOnCard.value = next.nowOnCard ?? nowOnCard.value;
  seen.value = next.seen;
  await nextTick();
  field.value?.focus();
}

function enter(event: KeyboardEvent): void {
  if (event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) void save();
}

onMounted(() => {
  dialog.value?.showModal();
  field.value?.focus();
  field.value?.setSelectionRange(command.value.length, command.value.length);
});
</script>

<template>
  <dialog ref="dialog" class="checkDialog" aria-labelledby="check-dialog-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="check-dialog-title">Check of {{ cardKey }}</h2>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <form novalidate @submit.prevent="save">
      <label>
        Command
        <textarea ref="field" v-model="command" class="commandField" rows="1" maxlength="2000" spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" aria-required="true" aria-describedby="check-folder" :readonly="isSending" @keydown.enter="enter"></textarea>
      </label>
      <template v-if="nowOnCard !== null">
        <p class="details">Now on the card:</p>
        <CommandBox :text="nowOnCard" label="Command now on the card" />
      </template>
      <p id="check-folder" class="details">{{ seen.place.kind === "folder" ? `In ${seen.place.folder}, the folder of ${bot}` : "" }}</p>
      <p>It runs each time that {{ bot }} says that the card is done, for at most {{ mostMinutes }} minutes. It passes if it ends without an error.</p>
      <label v-if="canAllowWorktree" class="check">
        <input v-model="allowsWorktree" type="checkbox" aria-describedby="check-worktree" />
        <span>Also in a worktree of this repository</span>
      </label>
      <p v-if="canAllowWorktree" id="check-worktree" class="details">{{ bot }} says which one with its result. A bot that can write in the repository can make another folder look like a worktree.</p>
      <h3>Before you save</h3>
      <ul>
        <li>It runs files that bots can change, with your access to this computer, and asks nothing.</li>
        <li v-if="!canAllowWorktree || !allowsWorktree">It looks only at this folder. What a bot does in a worktree isn't checked.</li>
        <li>What the command leaves open ends with it, such as a server for the tests.</li>
        <li>The end of the output is saved here and goes to {{ bot }}, also if it shows a password or a key.</li>
      </ul>
      <label v-if="seen.place.kind === 'folder' && seen.place.touchesTeamData" class="check">
        <input ref="dataBox" v-model="isTeamDataConfirmed" type="checkbox" aria-required="true" />
        <span class="problem">This folder has the data of the app. The command can change or delete the team, and I want it to run there.</span>
      </label>
      <div class="actions">
        <button type="button" @click="closeAtOnce(dialog)">Cancel</button>
        <button type="submit" class="main" :disabled="isSending">{{ action }}</button>
      </div>
    </form>
  </dialog>
</template>
