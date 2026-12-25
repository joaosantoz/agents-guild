<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import type { ModelAndEffort } from "../../contract/model.ts";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { showConversationOf } from "../conversation/chosen.ts";
import { oldestWork } from "./background.ts";
import ModelLine from "./model/ModelLine.vue";
import { listedText } from "./model/texts.ts";
import type { Refusal } from "./requests.ts";
import { botText, canRemove, canTurnOff, canTurnOn } from "./text.ts";

const { bot, now, rows, refusal, ask } = defineProps<{ readonly bot: BotView; readonly now: number; readonly rows: readonly AgentRow[]; readonly refusal: Refusal | null; readonly isSending: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ open: [row: AgentRow]; turnOn: []; turnOff: []; closeOld: []; write: []; edit: []; remove: []; model: [wanted: ModelAndEffort | null] }>();

const modelLink = useTemplateRef("modelLink");
const focusModel = () => modelLink.value?.focus();
defineExpose({ bot: bot.id, focusModel });

const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const own = computed(() => rowAt(bot.address));
const shown = computed(() => botText(bot, own.value));
const work = computed(() => oldestWork(bot, now));
const problem = computed(() => refusal?.message ?? shown.value.reason);
const otherAddress = computed(() => refusal?.address ?? shown.value.address);
const other = computed(() => rowAt(otherAddress.value));
const modelText = computed(() => bot.model && listedText(bot.model));
const isChangingModel = computed(() => bot.model?.change?.kind === "changing");
</script>

<template>
  <li class="row">
    <div class="what">
      <p class="title" :title="bot.name">{{ bot.name }}</p>
      <p v-if="bot.description" class="message">{{ bot.description }}</p>
      <p class="details">
        <span class="part">{{ bot.agent }}</span> ·
        <template v-if="modelText"><button ref="modelLink" type="button" class="link part" :aria-label="`Model of ${bot.name}: ${modelText}. Change…`" @click="emit('model', null)">{{ modelText }}</button> · </template>
        {{ bot.folder }}
      </p>
      <ModelLine v-if="bot.model" :bot="bot" :model="bot.model" :now="now" :ask="ask" @choose="(wanted) => emit('model', wanted)" @ended="focusModel" />
      <p v-if="work" class="background">
        <strong>In the background</strong>
        {{ " " }}
        <span class="oldest"><span class="name" :title="work.name">{{ work.name }}</span>{{ " " }}<span class="since">{{ work.since }}</span></span>
      </p>
      <p v-if="problem" class="problem" role="alert">
        {{ problem }}
        <button v-if="other" type="button" class="link" @click="emit('open', other)">Open {{ other.title }}</button>
        <template v-else-if="otherAddress">It is in the terminal {{ otherAddress }}.</template>
      </p>
    </div>
    <div class="state">
      <p class="situation" :class="shown.tone">{{ shown.text }}</p>
      <div class="actions">
        <button type="button" :aria-label="`Show the conversation of ${bot.name}`" @click="showConversationOf(bot)">Conversation</button>
        <button v-if="own && !isChangingModel" type="button" :aria-label="`Open the terminal of ${bot.name}`" @click="emit('open', own)">Open</button>
        <button v-if="canRemove(bot)" type="button" :aria-label="`Write to ${bot.name}`" @click="emit('write')">Write</button>
        <button v-if="canTurnOn(bot) && !isChangingModel" type="button" :disabled="isSending" :aria-label="`Turn on ${bot.name}`" @click="emit('turnOn')">Turn on</button>
        <button v-if="canTurnOff(bot) && !isChangingModel" type="button" :disabled="isSending" :aria-label="`Turn off ${bot.name}`" @click="emit('turnOff')">Turn off…</button>
        <button v-if="bot.oldTerminal" type="button" :disabled="isSending" :aria-label="`Close the old terminal of ${bot.name}`" @click="emit('closeOld')">Close old terminal…</button>
        <button type="button" :aria-label="`Edit ${bot.name}`" @click="emit('edit')">Edit…</button>
        <button v-if="canRemove(bot) && !isChangingModel" type="button" :disabled="isSending" :aria-label="`Remove ${bot.name}`" @click="emit('remove')">Remove…</button>
      </div>
    </div>
    <slot />
  </li>
</template>
