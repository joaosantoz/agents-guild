<script setup lang="ts">
import { computed, nextTick, onMounted, useTemplateRef } from "vue";
import { cardPriorities, cardTypes, type CardPriority, type CardType, type EpicView } from "../../contract/board.ts";
import CameBack from "../CameBack.vue";
import FormOthers from "../FormOthers.vue";
import { newCardIn, newCardName } from "../kept-texts.ts";
import { type BoardModel, emptyCard, type NewCard } from "./model.ts";
import { fieldNames } from "./text.ts";
import { closeAtOnce } from "../team/close-at-once.ts";

const { team, model, bots, epics } = defineProps<{ readonly team: string; readonly model: BoardModel; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly epics: readonly EpicView[] }>();
const emit = defineEmits<{ close: [] }>();

const newCard = computed(() => model.newCard.value);
const newProblem = computed(() => model.newProblem.value);
const isCreating = computed(() => model.isCreating.value);
const dialog = useTemplateRef("dialog");
const titleField = useTemplateRef("titleField");
const cameBackAt = computed(() => model.newCameBackAt());
const epicSelect = useTemplateRef("epicSelect");
const submit = useTemplateRef("submit");

const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;

function write(changes: Partial<NewCard>): void {
  model.newCard.value = { ...newCard.value, ...changes };
}

const names = { title: fieldNames.title, details: fieldNames.details, doneWhen: fieldNames.doneWhen };
function textsIn(content: unknown) {
  const kept = newCardIn(content);
  return kept && { texts: kept, writtenAt: kept.writtenAt };
}

function discard(): void {
  model.newCard.value = emptyCard;
  titleField.value?.focus();
}

async function send(): Promise<void> {
  const hadEpic = newCard.value.epic !== null;
  if (await model.create()) return closeAtOnce(dialog.value);
  await nextTick();
  if (hadEpic && newCard.value.epic === null) (epicSelect.value ?? submit.value)?.focus();
}

onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="opened" aria-label="New card" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2>New card</h2>
    <p v-if="newProblem" class="problem" role="alert">{{ newProblem }}</p>
    <CameBack v-if="cameBackAt !== null && !isCreating" :at="cameBackAt" :now="Date.now()" can-discard @discard="discard" />
    <FormOthers :team="team" :place="newCardName(model.project.value ?? 0)" :names="names" :own="newCard" :texts-in="textsIn" :now="Date.now()" @discarded="titleField?.focus()" />
    <form @submit.prevent="send">
      <fieldset :disabled="isCreating">
        <label class="wide">
          {{ fieldNames.title }}
          <input ref="titleField" :value="newCard.title" required maxlength="200" autofocus @input="write({ title: valueIn($event) })" />
        </label>
        <label class="wide">
          {{ fieldNames.details }}
          <textarea :value="newCard.details" rows="6" @input="write({ details: valueIn($event) })"></textarea>
        </label>
        <label class="wide">
          {{ fieldNames.doneWhen }}
          <textarea class="short" :value="newCard.doneWhen" rows="3" @input="write({ doneWhen: valueIn($event) })"></textarea>
        </label>
        <label>
          {{ fieldNames.priority }}
          <select :value="newCard.priority ?? ''" @change="write({ priority: (valueIn($event) || null) as CardPriority | null })">
            <option value="">None</option>
            <option v-for="priority in cardPriorities" :key="priority">{{ priority }}</option>
          </select>
        </label>
        <label>
          {{ fieldNames.cardKind }}
          <select :value="newCard.cardKind ?? ''" @change="write({ cardKind: (valueIn($event) || null) as CardType | null })">
            <option value="">None</option>
            <option v-for="type in cardTypes" :key="type">{{ type }}</option>
          </select>
        </label>
        <label>
          Bot
          <select :value="newCard.bot ?? ''" @change="write({ bot: Number(valueIn($event)) || null })">
            <option value="">No bot</option>
            <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
          </select>
        </label>
        <label v-if="epics.length">
          Epic
          <select ref="epicSelect" :value="newCard.epic ?? ''" @change="write({ epic: Number(valueIn($event)) || null })">
            <option value="">No epic</option>
            <option v-for="{ id, name } in epics" :key="id" :value="id">{{ name }}</option>
          </select>
        </label>
      </fieldset>
      <div class="actions">
        <button type="button" @click="closeAtOnce(dialog)">Close</button>
        <button ref="submit" type="submit" :disabled="isCreating">Create card</button>
      </div>
    </form>
  </dialog>
</template>
