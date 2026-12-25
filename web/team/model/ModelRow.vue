<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import type { BotView } from "../../../contract/team.ts";
import type { AgentRow } from "../../agents/rows.ts";
import type { Ask } from "../../connection.ts";
import Icon from "../../Icon.vue";
import ModelLine from "./ModelLine.vue";
import { listedText } from "./texts.ts";

const { bot, row, now, ask } = defineProps<{ readonly bot: BotView; readonly row: AgentRow | null; readonly now: number; readonly ask: Ask }>();

const button = useTemplateRef("button");
const line = useTemplateRef("line");
const text = computed(() => listedText(bot.model));
</script>

<template>
  <div class="modelRow">
    <dt class="hidden">Model</dt>
    <dd>
      <button id="model-of-bot" ref="button" type="button" class="modelButton" :aria-label="`Model of ${bot.name}: ${text}. Change…`" @click="line?.choose(null)"><span>Model</span><span class="used">{{ text }}</span><Icon name="forward" /></button>
      <ModelLine ref="line" :bot="bot" :model="bot.model" :row="row" :now="now" :ask="ask" @ended="button?.focus()" />
    </dd>
  </div>
</template>
