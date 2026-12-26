<script setup lang="ts">
import { computed } from "vue";
import LargePicture from "../files/LargePicture.vue";
import { hourText } from "../list/time.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import type { LargeImage, SentImages } from "./provided.ts";
import { deletionText, unseenText } from "./shown.ts";

const { large, images } = defineProps<{ readonly large: LargeImage; readonly images: SentImages }>();
const emit = defineEmits<{ close: []; remove: [] }>();

const { nextOf, turn, again, ask, keep, cannotDraw } = images;
const count = computed(() => large.from.images.length);
const name = computed(() => `Image ${large.from.images.findIndex(({ id }) => id === large.image.id) + 1} of ${count.value}`);
const hour = computed(() => hourText(large.from.atMilliseconds));
// `large` changes with each image, so these are read again.
const ends = computed(() => (large && (nextOf(-1) || nextOf(1)) ? { isFirst: !nextOf(-1), isLast: !nextOf(1) } : { isFirst: null, isLast: null }));
const picture = computed(() => (large.answer?.kind === "read" ? { blob: large.answer.bytes, width: large.image.width, height: large.image.height } : null));
const unseen = computed(() => (large.answer && large.answer.kind !== "read" ? large.answer.kind : null));
</script>

<template>
  <LargePicture :picture="picture" :known="large.image" :alt="name" :has-problem="unseen !== null" :is-first="ends.isFirst" :is-last="ends.isLast" @close="emit('close')" @turn="turn" @damaged="cannotDraw">
    <template #name>
      <h2 id="name-of-picture" class="pictureName" aria-live="polite">{{ count > 1 ? `${name} · ${hour}` : hour }}</h2>
    </template>
    <template #actions><button v-if="unseen !== 'deleted'" type="button" class="small" @click="ask">Delete…</button></template>
    <template #problem>
      <div v-if="unseen" class="unseenImage" role="alert">{{ unseenText[unseen] }} <button v-if="unseen === 'unreadable'" type="button" class="link" @click="again">Try again</button></div>
    </template>
  </LargePicture>
  <ConfirmDialog v-if="large.question" title="Delete this image?" :warning="null" :text="deletionText(large.from.whose)" action="Delete" :refusal="large.question.refusal" :is-sending="large.question.isSending" @confirm="emit('remove')" @close="keep" />
</template>
