<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";
import { cardPlaces, cardPriorities, cardTypes, type CardLabel, type CardPlace, type CardPriority, type CardType, type EpicView } from "../../contract/board.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import type { Field } from "./draft.ts";
import { mentioned } from "./mentions.ts";
import MentionText from "./MentionText.vue";
import type { BoardModel, Opened } from "./model.ts";
import { stepped } from "./moves.ts";
import CheckResult from "./CheckResult.vue";
import { checkText } from "./check-text.ts";
import { waitText } from "./wait-text.ts";
import { authorName, changeAnchor, changeText, fieldNames, type Names, placeNames } from "./text.ts";

const { model, card, prefix, prefixes, bots, epics, botName } = defineProps<{ readonly model: BoardModel; readonly card: Opened; readonly prefix: string; readonly prefixes: readonly string[]; readonly bots: readonly { readonly id: number; readonly name: string }[]; readonly epics: readonly EpicView[]; readonly botName: Names }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const needsReading = computed(() => model.needsReading());
const hasChanges = computed(() => model.hasChanges());
const hasUnsavedText = computed(() => model.hasUnsavedText());
const dialog = useTemplateRef("dialog");
const isRemoving = ref(false);
const key = computed(() => `${prefix}-${card.number}`);
const isLocked = computed(() => card.isSending || card.isGone);
const labels = computed(() => model.labels.value);
const lines = computed(() => model.list.value?.lines ?? []);
const check = computed(() => waitText(card, prefix, botName) ?? checkText(card.work, card.nowMilliseconds));
const up = computed(() => stepped(lines.value, lines.value, card.number, "up"));
const down = computed(() => stepped(lines.value, lines.value, card.number, "down"));
const inTexts = computed(() => mentioned([card.card.title, card.card.details, card.card.doneWhen], prefixes));
const allMentioned = computed(() => mentioned([...inTexts.value, ...card.history.flatMap(({ value, reason }) => [value ?? "", reason ?? ""])], prefixes));
const askedFor = computed(() => JSON.stringify(allMentioned.value));

function follow(label: CardLabel): void {
  emit("openCard", label);
}

watch(() => [askedFor.value, model.list.value] as const, () => void model.readLabels(allMentioned.value), { immediate: true });

const theirs = (name: Field) => ({ title: card.card.title, details: card.card.details, doneWhen: card.card.doneWhen, priority: card.card.priority, cardKind: card.card.kind })[name] || "(empty)";
const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;

function chosen(event: Event, onCard: string): string {
  const select = event.target as HTMLSelectElement;
  const { value } = select;
  select.value = onCard;
  return value;
}

function assign(event: Event): void {
  void model.act("assign", { bot: Number(chosen(event, String(card.card.bot ?? ""))) || null });
}

function putInEpic(event: Event): void {
  void model.act("epic", { epic: Number(chosen(event, String(card.card.epic ?? ""))) || null });
}

function move(event: Event): void {
  void model.act("move", { place: chosen(event, card.card.place) as CardPlace, before: null });
}

function fix(event: Event): void {
  (event.target as HTMLInputElement).checked = card.card.isFixed;
  void model.act("fix", { isFixed: !card.card.isFixed });
}

function remove(): void {
  isRemoving.value = false;
  void model.act("remove");
}

onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="opened" :aria-label="`Card ${key}`" @close="model.close()">
    <header>
      <h2>{{ key }}</h2>
      <button type="button" @click="dialog?.close()">Close</button>
    </header>
    <p v-if="card.isGone" class="problem" role="alert">This card isn't on the board anymore. What you wrote is still here.</p>
    <template v-else>
      <p v-if="card.problem" class="problem" role="alert">{{ card.problem }}</p>
      <p v-if="card.readProblem" class="problem" role="alert">{{ card.readProblem }}</p>
    </template>
    <CheckResult v-if="check" :shown="check" :bot="card.work?.bot.name ?? ''" />
    <form aria-label="Texts of the card" @submit.prevent="model.save()">
      <fieldset :disabled="isLocked">
        <label class="wide">
          {{ fieldNames.title }}
          <input :value="card.draft.values.title" required maxlength="200" @input="model.write('title', valueIn($event))" />
        </label>
        <label class="wide">
          {{ fieldNames.details }}
          <textarea :value="card.draft.values.details" rows="6" @input="model.write('details', valueIn($event))"></textarea>
        </label>
        <label class="wide">
          {{ fieldNames.doneWhen }}
          <textarea :value="card.draft.values.doneWhen" rows="3" @input="model.write('doneWhen', valueIn($event))"></textarea>
        </label>
        <label>
          {{ fieldNames.priority }}
          <select :value="card.draft.values.priority ?? ''" @change="model.write('priority', (valueIn($event) || null) as CardPriority | null)">
            <option value="">None</option>
            <option v-for="priority in cardPriorities" :key="priority">{{ priority }}</option>
          </select>
        </label>
        <label>
          {{ fieldNames.cardKind }}
          <select :value="card.draft.values.cardKind ?? ''" @change="model.write('cardKind', (valueIn($event) || null) as CardType | null)">
            <option value="">None</option>
            <option v-for="type in cardTypes" :key="type">{{ type }}</option>
          </select>
        </label>
      </fieldset>
      <p v-if="inTexts.some((mention) => labels.has(mention))" class="mentions">
        Cards mentioned: <template v-for="mention in inTexts" :key="mention"> <MentionText :text="mention" :prefixes="prefixes" :labels="labels" @open="follow" /></template>
      </p>
      <div v-for="name in card.draft.changedUnder" :key="name" class="theirs">
        <p>{{ fieldNames[name] }} changed while you were writing. Now on the card:</p>
        <p class="text">{{ theirs(name) }}</p>
        <button type="button" @click="model.useTheirs(name)">Use this</button>
      </div>
      <div class="actions">
        <button v-if="hasChanges" type="button" :disabled="isLocked" @click="model.dropChanges()">Drop my changes</button>
        <button type="submit" :disabled="isLocked || !hasChanges">Save</button>
      </div>
    </form>
    <fieldset :disabled="isLocked">
      <label>
        Column
        <select :value="card.card.place" @change="move">
          <option v-for="place in cardPlaces" :key="place" :value="place">{{ placeNames[place] }}</option>
        </select>
      </label>
      <label>
        Bot
        <select :value="card.card.bot ?? ''" @change="assign">
          <option value="">No bot</option>
          <option v-for="{ id, name } in bots" :key="id" :value="id">{{ name }}</option>
        </select>
      </label>
      <label v-if="epics.length">
        Epic
        <select :value="card.card.epic ?? ''" @change="putInEpic">
          <option value="">No epic</option>
          <option v-for="{ id, name } in epics" :key="id" :value="id">{{ name }}</option>
        </select>
      </label>
      <div class="actions">
        <button type="button" :disabled="!up" @click="up && model.act('move', up)">Move up</button>
        <button type="button" :disabled="!down" @click="down && model.act('move', down)">Move down</button>
      </div>
      <label class="wide check">
        <input type="checkbox" :checked="card.card.isFixed" @change="fix" />
        Fixed in its place, where no bot can move it
      </label>
    </fieldset>
    <section aria-label="Approval">
      <h3>Approval</h3>
      <p v-if="!card.card.approval">Not approved.</p>
      <template v-else>
        <p>Approved by {{ authorName(card.card.approval.author, botName) }}.</p>
        <details v-if="card.card.approval.changedSince.length">
          <summary>Changed after the approval</summary>
          <div v-for="change in card.card.approval.changedSince" :key="change.id">
            <p>{{ changeText(change, botName) }}</p>
            <p class="details">Before:</p>
            <p class="text">{{ change.previous || "(empty)" }}</p>
            <p class="details">After:</p>
            <p class="text">{{ change.value || "(empty)" }}</p>
          </div>
        </details>
      </template>
      <p v-if="needsReading" class="problem" role="status">The text changed while the card was open. <button type="button" @click="model.markRead()">I read it</button></p>
      <template v-else>
        <label>
          Reason (optional)
          <input :value="card.reason" :disabled="isLocked" @input="model.writeReason(valueIn($event))" />
        </label>
        <p v-if="hasUnsavedText" class="details">Save or drop your changes before you approve.</p>
        <div class="actions">
          <button type="button" :disabled="isLocked || hasUnsavedText" @click="model.decide('approve')">Approve</button>
          <button v-if="card.card.approval" type="button" :disabled="isLocked" @click="model.decide('unapprove')">Take back the approval</button>
        </div>
      </template>
    </section>
    <section aria-label="History">
      <h3>History and comments</h3>
      <ol class="history">
        <li v-for="change in card.history" :id="changeAnchor(change.source, change.id)" :key="changeAnchor(change.source, change.id)">
          <p>{{ changeText(change, botName) }} <span class="details">{{ new Date(change.createdAtMilliseconds).toLocaleString() }}</span></p>
          <p v-if="change.field === 'comment'" class="text"><MentionText :text="change.value ?? ''" :prefixes="prefixes" :labels="labels" @open="follow" /></p>
          <p v-if="change.reason" class="text">Reason: <MentionText :text="change.reason" :prefixes="prefixes" :labels="labels" @open="follow" /></p>
        </li>
      </ol>
      <form aria-label="New comment" @submit.prevent="model.comment()">
        <label>
          Comment
          <textarea :value="card.comment" :disabled="isLocked" rows="2" required @input="model.writeComment(valueIn($event))"></textarea>
        </label>
        <div class="actions">
          <button type="submit" :disabled="isLocked">Add comment</button>
          <button type="button" class="danger" :disabled="isLocked" @click="isRemoving = true">Remove card…</button>
        </div>
      </form>
    </section>
    <ConfirmDialog
      v-if="isRemoving"
      :title="`Remove ${key}, ${card.card.title}?`"
      :warning="null"
      text="It leaves the board. Its history is kept."
      action="Remove"
      :refusal="null"
      :is-sending="card.isSending"
      @confirm="remove"
      @close="isRemoving = false"
    />
  </dialog>
</template>
