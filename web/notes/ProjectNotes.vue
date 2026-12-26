<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CommandNote, NoteAuthor } from "../../contract/notes.ts";
import type { BotView } from "../../contract/team.ts";
import CameBack from "../CameBack.vue";
import FormOthers from "../FormOthers.vue";
import { noteName, noteTextIn } from "../kept-texts.ts";
import type { Ask } from "../connection.ts";
import BotPicture from "../list/BotPicture.vue";
import { createSaving, isBeingSaved, lostText, type SavingStep } from "../saving.ts";
import SavingLine from "../SavingLine.vue";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import NoteChanges from "./NoteChanges.vue";
import { createNoteList, unreadList } from "./list.ts";
import { noteRequests } from "./requests.ts";
import { decisionText, noteTitle, removalText, savedText } from "./text.ts";
import { unlessRefused } from "../refused.ts";

const { team, project, draft, bots, version, isShown, ask } = defineProps<{ readonly team: string; readonly project: number; readonly draft: { text: string; isDecision: boolean; cameBackAt: number | null }; readonly bots: readonly BotView[]; readonly version: string; readonly isShown: boolean; readonly now: number; readonly ask: Ask }>();

function textsIn(content: unknown) {
  const kept = noteTextIn(content);
  return kept && { texts: kept, writtenAt: kept.writtenAt };
}

const requests = noteRequests(ask, project);
const list = shallowRef(unreadList);
const actions = createNoteList(requests, (next) => (list.value = next));
const isSending = ref(false);
const step = ref<SavingStep>("none");
const saving = createSaving((next) => (step.value = next));
const isSaving = computed(() => isBeingSaved(step.value));
const field = useTemplateRef("field");
const saved = ref<string | null>(null);
const refusal = ref<string | null>(null);
const question = shallowRef<{ readonly kind: "remove" | "decide"; readonly note: CommandNote } | null>(null);
const questionRefusal = ref<string | null>(null);

const asked = computed(() => {
  if (!question.value) return null;
  const { kind, note } = question.value;
  return kind === "remove" ? { title: "Remove this note?", warning: removalText, text: note.text, action: "Remove note" } : { title: "Make this note a decision?", warning: decisionText(note), text: note.text, action: "Make it a decision" };
});

function discard(): void {
  Object.assign(draft, { text: "", isDecision: false });
}

async function save(): Promise<void> {
  if (isSaving.value) return;
  const isAgain = saving.isLost();
  saved.value = null;
  refusal.value = null;
  const { text, isDecision } = draft;
  const attempt = saving.begin();
  const sent = await requests.save({ text, isDecision });
  const isSame = draft.text === text && draft.isDecision === isDecision;
  if (sent.kind === "refused") {
    if (!isSame || !saving.isNewest(attempt)) return;
    const isLost = sent.message === lostText;
    saving.end(isLost ? "lost" : "none");
    if (!isLost) refusal.value = sent.message;
    return;
  }
  if (isSame) {
    saving.end();
    // The first one can have saved it without an answer, and then the second one finds it there.
    const answer = isAgain ? { ...sent.answer, kind: "saved" as const } : sent.answer;
    saved.value = savedText(answer);
    if (answer.kind === "saved") discard();
  }
  await actions.refresh();
}

// The note says only the name of its author, and no two bots of a project have the same one.
function botOf(author: NoteAuthor): number | null {
  if (author.kind === "user" || author.isRemoved) return null;
  return bots.find((bot) => bot.name === author.name)?.id ?? null;
}

function show(kind: "remove" | "decide", note: CommandNote): void {
  questionRefusal.value = null;
  question.value = { kind, note };
}

async function confirm(): Promise<void> {
  const current = question.value;
  if (!current) return;
  isSending.value = true;
  const sent = await requests[current.kind](current.note);
  isSending.value = false;
  if (sent.kind === "done" && question.value === current) question.value = null;
  if (sent.kind === "refused") questionRefusal.value = sent.message;
  await actions.refresh();
}

onMounted(actions.refresh);
// Another text isn't the one that had no answer.
watch(() => [draft.text, draft.isDecision], () => {
  if (saving.isLost()) saving.end();
});
watch(() => [version, isShown] as const, () => {
  if (isShown) void actions.refresh();
});
</script>

<template>
  <form @submit.prevent="save">
    <fieldset>
      <label class="new" :for="`new-note-${project}`">New note</label>
      <div class="newNote">
        <input :id="`new-note-${project}`" ref="field" v-model="draft.text" :readonly="isSaving" required autocomplete="off" />
        <div class="under">
          <label class="check">
            <input v-model="draft.isDecision" type="checkbox" :disabled="isSaving" />
            This is a decision
          </label>
          <button type="submit" :disabled="isSaving">Save note</button>
        </div>
      </div>
      <SavingLine :step="step" :can-try="draft.text.trim() !== ''" @again="save" @to-field="field?.focus()" />
      <CameBack v-if="draft.cameBackAt !== null && !isSaving" :at="draft.cameBackAt" :now="now" can-discard @discard="discard" />
      <FormOthers :team="team" :place="noteName(project)" :names="{ text: null }" :own="draft" :texts-in="textsIn" :now="now" @discarded="field?.focus()" />
    </fieldset>
    <div class="answer">
      <p v-if="refusal" class="problem" role="alert">{{ refusal }}</p>
      <p class="details" role="status">{{ saved }}</p>
    </div>
  </form>
  <ul v-if="list.notes.length" class="savedNotes" aria-label="Notes of the project">
    <li v-for="note in list.notes" :key="note.id" class="note">
      <p class="text">{{ note.text }}</p>
      <div class="line">
        <p class="details">{{ note.id }} · <BotPicture v-if="botOf(note.author) !== null" :bot="botOf(note.author) ?? 0" :size="18" />{{ noteTitle(note, now) }}</p>
        <p v-if="note.isDecision" class="decision">Decision</p>
        <div class="actions">
          <button v-if="!note.isDecision" type="button" :aria-label="`Make the note ${note.id} a decision`" @click="show('decide', note)">Make it a decision</button>
          <button type="button" :aria-label="`Remove the note ${note.id}`" @click="show('remove', note)">Remove</button>
        </div>
      </div>
    </li>
  </ul>
  <p v-else-if="list.isRead" class="empty">This project has no notes.</p>
  <div v-else-if="!list.problem" aria-hidden="true">
    <div v-for="shape in 3" :key="shape" class="shape"><div></div><div></div></div>
  </div>
  <p v-if="unlessRefused(list.problem)" class="problem" role="alert">{{ list.problem }}</p>
  <div class="actions">
    <button v-if="unlessRefused(list.problem)" type="button" @click="actions.refresh">Try again</button>
    <button v-else-if="!list.problem && list.left" type="button" @click="actions.more">Show more ({{ list.left }})</button>
  </div>
  <NoteChanges :requests="requests" :version="version" :is-shown="isShown" :now="now" :bot-of="botOf" @restored="actions.refresh" />
  <ConfirmDialog v-if="asked" v-bind="asked" :refusal="questionRefusal" :is-sending="isSending" @confirm="confirm" @close="question = null" />
</template>
