<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import { shownPath } from "../permissions/command-text.ts";
import CommandLine from "../permissions/CommandLine.vue";
import CopyPath from "./CopyPath.vue";
import FolderOwner from "./FolderOwner.vue";
import LargePicture from "./LargePicture.vue";
import type { OpenedPicture } from "./provided.ts";
import { damaged, otherFolderOf } from "./texts.ts";

const { opened, bots } = defineProps<{ readonly opened: OpenedPicture; readonly bots: readonly BotView[] }>();
const emit = defineEmits<{ close: []; turn: [step: 1 | -1] }>();

const other = computed(() => opened.shown && otherFolderOf(opened.shown.place, opened.asked.bot.id, bots));
const path = computed(() => other.value?.path ?? opened.file.path);
const ownerId = useId();
const among = computed(() => opened.among);
const number = computed(() => among.value.findIndex((one) => one.path === opened.file.path) + 1);
const isAmong = computed(() => among.value.length > 1 && number.value > 0);
const isDamaged = ref(false);
const problem = computed(() => (isDamaged.value ? damaged.message : opened.problem));
watch(() => opened.shown, () => (isDamaged.value = false));
</script>

<template>
  <LargePicture :picture="opened.shown" :alt="path" :has-problem="Boolean(problem)" :is-first="isAmong ? number === 1 : null" :is-last="isAmong ? number === among.length : null" :aria-describedby="other?.owner ? ownerId : undefined" @close="emit('close')" @turn="(step) => emit('turn', step)" @damaged="isDamaged = true">
    <template #name>
      <div class="pictureName">
        <h2 id="name-of-picture"><CommandLine :pieces="shownPath(path)" /></h2>
        <FolderOwner v-if="other?.owner" :id="ownerId" :bot="other.bot" :text="other.owner" />
      </div>
      <span v-if="isAmong" role="status">{{ number }} of {{ among.length }}</span>
    </template>
    <template #actions><CopyPath :path="path" /></template>
    <template #problem><p class="problem" role="alert">{{ problem }}</p></template>
  </LargePicture>
</template>
