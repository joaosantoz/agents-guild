<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import { seeingOf } from "../images/seeing.ts";
import { useImages } from "../images/useImages.ts";
import type { Given } from "../images/attached.ts";
import type { Quoted } from "../quote.ts";
import { noteSending } from "../motion/page.ts";
import QuoteLine from "../QuoteLine.vue";
import { wantedReply, wantedText } from "../reply.ts";
import { withText } from "../questions/choices.ts";
import type { SuggestedProject } from "../suggestions/model.ts";
import WriteField from "../suggestions/WriteField.vue";
import { createLetter, type Letter, letterText } from "./letter.ts";

const { team, bot, project, ask, isConnected } = defineProps<{ readonly team: string; readonly bot: BotView; readonly project: SuggestedProject; readonly ask: Ask; readonly isConnected: boolean }>();

const emit = defineEmits<{ sends: [] }>();

const isKept = ref(true);
const kept = keptDraft({ team, kind: "bot", id: bot.id }, () => localStorage, Date.now, (next) => (isKept.value = next));
const draft = ref(kept.first.text);
const actions = createLetter(ask, bot, kept, () => crypto.randomUUID(), (next) => {
  letter.value = next;
  if (next.kind === "saved") {
    draft.value = "";
    images.forget(images.shown.value.map(({ id }) => id));
  }
  quote.value = actions.quoted();
});
const quote = shallowRef<Quoted | null>(actions.quoted());
const letter = shallowRef<Letter>(actions.first);
const isFixed = computed(() => letter.value.kind === "sending" || letter.value.kind === "unknown");
const images = useImages({
  ask,
  first: kept.first.images ?? [],
  isConnected: () => isConnected,
  isFixed: () => isFixed.value,
  seeing: () => seeingOf([bot]),
  keep: (next) => actions.attach(draft.value, next),
});
const canSend = computed(() => isConnected && letter.value.kind !== "sending" && (draft.value.trim() !== "" || images.has.value) && images.canSend.value);
const field = useTemplateRef("field");
const focus = () => field.value?.focus();
window.addEventListener("storage", kept.followOtherTab);
onUnmounted(() => window.removeEventListener("storage", kept.followOtherTab));

function write(text: string): void {
  draft.value = text;
  actions.write(text);
}

function reply(next: Quoted | null): void {
  actions.reply(draft.value, next);
  quote.value = actions.quoted();
  focus();
}

watch(
  wantedReply,
  async (wanted) => {
    if (wanted?.bot !== bot.id) return;
    wantedReply.value = null;
    reply(wanted.quote);
    await nextTick();
    focus();
  },
  { immediate: true },
);
// A message that is being sent keeps its own text, so this one waits for it.
watch(
  () => (isFixed.value ? null : wantedText.value),
  async (wanted) => {
    if (wanted?.bot !== bot.id) return;
    wantedText.value = null;
    write(withText(draft.value, wanted.text));
    await nextTick();
    focus();
  },
  { immediate: true },
);
function addImages(files: readonly Given[]): void {
  if (images.add(files)) focus();
}
defineExpose({ focus, addImages });

function send(): void {
  emit("sends");
  noteSending();
  images.name();
  void actions.send(draft.value);
}

// The button leaves when it is pressed, so who is on it with the keyboard goes to the field.
function again(event: MouseEvent): void {
  const isOfKeyboard = (event.currentTarget as HTMLElement).matches(":focus-visible");
  send();
  if (isOfKeyboard) focus();
}
</script>

<template>
  <form class="letter" :aria-label="`Message to ${bot.name}`" @submit.prevent="canSend && send()">
    <QuoteLine v-if="quote" :quote="quote" :is-fixed="isFixed" @remove="reply(null)" />
    <p v-if="!isKept" role="status" class="details">{{ notKeptText }}</p>
    <p v-if="images.problem.value" role="alert" class="problem">{{ images.problem.value }}</p>
    <p v-if="images.note.value" role="status" class="details">{{ images.note.value }}</p>
    <WriteField ref="field" :value="draft" :project="project" :ask="ask" :name="`Message to ${bot.name}`" :placeholder="isConnected ? `Message ${bot.name}` : 'Nothing is sent until the connection is back'" :can-send="canSend" :is-fixed="isFixed" :images="images" @write="write" @send="send" />
    <div class="letterState">
      <p role="status" :class="letter.kind === 'refused' ? 'problem' : 'details'"><template v-if="letter.kind === 'refused'">Not sent. </template>{{ letter.kind === "saved" || letter.kind === "unknown" ? "" : letterText(letter) }}</p>
      <template v-if="letter.kind === 'unknown'">
        <p role="alert" class="problem">{{ letterText(letter) }}</p>
        <button type="button" class="small" :disabled="!canSend" @click="again">Try again</button>
        <button type="button" class="small" @click="actions.writeAnother">Edit as a new message</button>
      </template>
    </div>
  </form>
</template>
