<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { AcceptedBackground, BotModel, ModelAndEffort, ModelOptionsAnswer } from "../../../contract/model.ts";
import type { BotView } from "../../../contract/team.ts";
import type { Ask } from "../../connection.ts";
import { shownWork } from "../background.ts";
import type { BotText } from "../text.ts";
import WorkList from "../WorkList.vue";
import { type Choice, entriesOf, entryOf, firstChoice, hasUnknownEffort, lostModel, verdictOf, withModel } from "./choice.ts";
import { hasUnseenWork, mayCostMore, planOf } from "./plan.ts";
import { modelRequests, readModels, worksChanged, worksChangedText } from "./requests.ts";
import { presentText, usedText } from "./texts.ts";
import { closeAtOnce } from "../close-at-once.ts";

const { bot, model, wanted, situation, now, ask } = defineProps<{ readonly bot: BotView; readonly model: BotModel; readonly wanted: ModelAndEffort | null; readonly situation: BotText; readonly now: number; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();

const requests = modelRequests((path, body) => ask(path, body), () => crypto.randomUUID());
const dialog = useTemplateRef("dialog");
const cancel = useTemplateRef("cancel");
const select = useTemplateRef("select");
const options = shallowRef<ModelOptionsAnswer | "reading" | "failed">("reading");
const notRead = ref<string | null>(null);
const chosen = shallowRef<Choice>({ model: "", effort: "" });
const seen = shallowRef(bot.background);
const isSending = ref(false);
const problem = ref("");
const haveWorksChanged = ref(false);

const canChange = computed(() => model.case.kind !== "cantChange" && model.case.kind !== "notSupported");
const entries = computed(() => (typeof options.value === "string" ? [] : entriesOf(options.value, model.now)));
const entry = computed(() => entryOf(entries.value, chosen.value));
const verdict = computed(() => verdictOf(entries.value, chosen.value, model.now));
const plan = computed(() => planOf(bot, model));
const works = computed(() => shownWork(bot, true, now));
const lost = computed(() => (typeof options.value === "string" ? null : lostModel(options.value, model.now, entry.value)));
const costsMore = computed(() => verdict.value === "another" && mayCostMore(model, entry.value?.isNow === false));

async function read(): Promise<void> {
  options.value = "reading";
  const answer = await readModels(ask, bot.id);
  notRead.value = "reason" in answer ? answer.reason : null;
  options.value = "reason" in answer ? "failed" : answer;
  if ("reason" in answer) return;
  chosen.value = firstChoice(entries.value, model.now, wanted ?? (model.change?.kind === "waiting" ? model.change.to : null));
  await nextTick();
  if (document.activeElement === cancel.value) select.value?.focus();
}

onMounted(() => dialog.value?.showModal());

// A bot that can't change now may be able to while the dialog is open.
watch(canChange, (isPossible) => {
  if (isPossible && options.value === "reading") void read();
}, { immediate: true });

// The second press of the same gesture, or a key that is held, can't accept a work that the first one just showed.
const sameGesture = 500;
let lookedAt = -Infinity;

function look(): void {
  lookedAt = performance.now();
  haveWorksChanged.value = true;
  seen.value = bot.background;
}

function acceptedOf(kind: AcceptedBackground["kind"]): AcceptedBackground {
  return kind === "stop" ? { kind, keys: bot.background.kind === "known" ? bot.background.keys : [] } : { kind };
}

async function change(kind: AcceptedBackground["kind"]): Promise<void> {
  if (isSending.value || verdict.value !== "another") return;
  if (kind !== "wait" && performance.now() - lookedAt < sameGesture) {
    lookedAt = performance.now();
    return;
  }
  haveWorksChanged.value = false;
  problem.value = "";
  if (kind !== "wait" && hasUnseenWork(seen.value, bot.background)) return look();
  isSending.value = true;
  const sent = await requests.change(bot.id, { ...chosen.value, background: acceptedOf(kind) });
  isSending.value = false;
  if (sent.kind === "done") return closeAtOnce(dialog.value);
  if (sent.refusal.code === worksChanged) return look();
  problem.value = sent.refusal.message;
}

async function undo(): Promise<void> {
  const { before } = model;
  if (isSending.value || !before) return;
  problem.value = "";
  isSending.value = true;
  const sent = await requests.undo(before.change);
  isSending.value = false;
  if (sent.kind === "done") return closeAtOnce(dialog.value);
  if (sent.refusal.code !== "would_stop_work" || typeof options.value === "string") {
    problem.value = sent.refusal.message;
    return;
  }
  chosen.value = firstChoice(entries.value, model.now, before);
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="model-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="model-title">Model of {{ bot.name }}</h2>
    <template v-if="!canChange">
      <p v-if="model.case.kind === 'notSupported'">{{ bot.agent }} doesn't tell its model or which ones it accepts, so the app can't change it.</p>
      <template v-else>
        <p role="status">The model can't change now. {{ bot.name }}: {{ situation.text }}.</p>
        <p v-if="situation.reason" class="details">{{ situation.reason }}</p>
      </template>
      <div class="actions">
        <button type="button" autofocus @click="closeAtOnce(dialog)">Close</button>
      </div>
    </template>
    <form v-else @submit.prevent="change(plan.accepted)">
      <p class="details">{{ presentText(bot, model) }}</p>
      <p v-if="model.chosen" class="details">You chose {{ usedText(model.chosen) }} here. It returns when {{ bot.name }} starts again.</p>
      <p v-if="options === 'reading'" class="details" role="status">Reading the models of {{ bot.agent }}…</p>
      <div v-else-if="options === 'failed'" class="unread">
        <p class="problem" role="alert">The app can't read the models of {{ bot.agent }} now.</p>
        <p v-if="notRead" class="details">{{ notRead }}</p>
        <button type="button" @click="read">Try again</button>
      </div>
      <template v-else>
        <fieldset :disabled="isSending">
          <label>
            Model
            <select ref="select" :value="chosen.model" @change="chosen = withModel(entries, chosen, ($event.target as HTMLSelectElement).value)">
              <option v-if="model.now.kind === 'notKnown'" value="" disabled>Choose a model</option>
              <option v-for="one in entries" :key="one.model" :value="one.model">{{ one.label }}</option>
            </select>
          </label>
          <label v-if="!entry || entry.efforts.length || hasUnknownEffort(entry, model.now)">
            Effort
            <select :value="chosen.effort" :disabled="!entry" @change="chosen = { ...chosen, effort: ($event.target as HTMLSelectElement).value }">
              <option v-if="!entry" value=""></option>
              <option v-else-if="hasUnknownEffort(entry, model.now)" value="">Not known (now)</option>
              <option v-for="effort in entry?.efforts ?? []" :key="effort">{{ effort }}</option>
            </select>
          </label>
          <p v-else class="details">{{ entry.label }} has no effort to choose.</p>
        </fieldset>
        <p v-if="haveWorksChanged" class="problem" role="alert">{{ worksChangedText }}</p>
        <div class="plan" role="status">
          <p v-if="verdict === 'nothing'">Choose a model or an effort.</p>
          <p v-else-if="verdict === 'same'">{{ bot.name }} already uses this.</p>
          <template v-else>
            <p v-for="text in plan.texts" :key="text">{{ text }}</p>
            <template v-if="plan.worksText && works.kind === 'list'">
              <p>{{ plan.worksText }}</p>
              <WorkList :lines="[...works.first, ...works.rest]" />
              <p v-if="works.unlisted" class="details">and {{ works.unlisted }} more</p>
            </template>
            <p v-if="plan.note" class="details">{{ plan.note }}</p>
            <p v-if="lost" class="lost">You can't undo this change, because {{ lost }} isn't in the list of models.</p>
            <p v-if="costsMore" class="details">The first answer after this change reads the whole conversation again and can cost more.</p>
          </template>
        </div>
      </template>
      <p v-if="model.before" class="before details">
        Before: {{ usedText(model.before) }}
        <button type="button" class="link" :disabled="isSending" :aria-label="`Undo: ${bot.name} returns to ${usedText(model.before)}`" @click="undo">Undo</button>
      </p>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <div class="actions">
        <button ref="cancel" type="button" autofocus @click="closeAtOnce(dialog)">Cancel</button>
        <button v-if="plan.stop && verdict === 'another'" type="button" class="danger" :disabled="isSending" @click="change('stop')">{{ plan.stop }}</button>
        <button type="submit" class="main" :disabled="isSending || verdict !== 'another'">{{ verdict === "another" ? plan.change : "Change" }}</button>
      </div>
    </form>
  </dialog>
</template>
