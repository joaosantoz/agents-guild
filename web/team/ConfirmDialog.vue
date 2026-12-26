<script setup lang="ts">
import { onMounted, useTemplateRef } from "vue";
import { closeAtOnce } from "./close-at-once.ts";
import type { AskedWork } from "./background.ts";
import type { OpenCards } from "./open-cards.ts";
import WorkList from "./WorkList.vue";

defineProps<{ readonly title: string; readonly warning: string | null; readonly work?: AskedWork | null; readonly openCards?: OpenCards | null; readonly text: string; readonly points?: readonly string[]; readonly note?: string | null; readonly action: string; readonly back?: string | undefined; readonly refusal: string | null; readonly isSending: boolean }>();
const emit = defineEmits<{ confirm: []; close: [] }>();

const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" aria-labelledby="confirm-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="confirm-title">{{ title }}</h2>
    <p v-if="refusal" class="problem" role="alert">{{ refusal }}</p>
    <p v-if="warning" class="problem">{{ warning }}</p>
    <template v-if="work?.kind === 'list'">
      <p class="problem">It has work in the background, which may stop or go on without the bot:</p>
      <WorkList :lines="work.first" />
      <p v-if="work.more" class="details moreWorks">and {{ work.more }} more</p>
    </template>
    <slot />
    <p>{{ text }}</p>
    <ul v-if="points?.length">
      <li v-for="point in points" :key="point">{{ point }}</li>
    </ul>
    <template v-if="openCards?.kind === 'list'">
      <p>{{ openCards.sentence }}</p>
      <ul>
        <li v-for="card in openCards.first" :key="card.key">{{ card.key }} {{ card.title }}</li>
      </ul>
      <p v-if="openCards.more" class="details moreWorks">and {{ openCards.more }} more</p>
    </template>
    <p v-if="note">{{ note }}</p>
    <p v-if="openCards?.kind === 'notKnown'" class="details">It isn't known if it has open work on cards.</p>
    <p v-if="work?.kind === 'notKnown'" class="details">It isn't known if it has work in the background.</p>
    <slot name="after" />
    <div class="actions">
      <button type="button" autofocus @click="closeAtOnce(dialog)">{{ back ?? "Cancel" }}</button>
      <button type="button" class="danger" :disabled="isSending" @click="emit('confirm')">{{ action }}</button>
    </div>
  </dialog>
</template>
