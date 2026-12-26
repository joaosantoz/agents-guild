<script setup lang="ts">
import type { BotView } from "../../contract/team.ts";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { chartState, jobText } from "./tree.ts";

defineProps<{ readonly bot: BotView; readonly row: BotRow; readonly isTree: boolean }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <button type="button" class="chartBot" :data-bot="bot.id" :title="isTree ? bot.name : undefined" @click="emit('open')">
    <BotPicture :bot="bot.id" :size="isTree ? 52 : 38" :mark="row.mark === 'new' ? null : row.mark" :face="row.face" />
    <span class="who"><span class="name">{{ bot.name }}</span><span class="hidden">, </span><span class="job" :class="{ hidden: isTree }">{{ jobText(bot) }}</span></span>
    <span v-if="chartState(row)" class="state" :class="{ isStrong: row.isStrong }"><span class="hidden">, </span>{{ chartState(row) }}</span>
  </button>
</template>
