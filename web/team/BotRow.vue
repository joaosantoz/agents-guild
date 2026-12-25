<script setup lang="ts">
import { computed } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { showConversationOf } from "../conversation/chosen.ts";
import { oldestWork } from "./background.ts";
import type { Refusal } from "./requests.ts";
import { botText, canRemove, canTurnOff, canTurnOn, isProblem } from "./text.ts";

const { bot, now, rows, refusal } = defineProps<{ readonly bot: BotView; readonly now: number; readonly rows: readonly AgentRow[]; readonly refusal: Refusal | null; readonly isSending: boolean }>();
const emit = defineEmits<{ open: [row: AgentRow]; turnOn: []; turnOff: []; closeOld: []; write: []; edit: []; remove: [] }>();

const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const own = computed(() => rowAt(bot.address));
const shown = computed(() => botText(bot, own.value));
const work = computed(() => oldestWork(bot, now));
const problem = computed(() => refusal?.message ?? shown.value.reason);
const otherAddress = computed(() => refusal?.address ?? shown.value.address);
const other = computed(() => rowAt(otherAddress.value));
</script>

<template>
  <li class="row">
    <div class="what">
      <p class="title" :title="bot.name">{{ bot.name }}</p>
      <p v-if="bot.description" class="message">{{ bot.description }}</p>
      <p class="details">{{ bot.agent }} · {{ bot.folder }}</p>
      <p v-if="work" class="background">
        <strong>In the background</strong>
        {{ " " }}
        <span class="oldest"><span class="name" :title="work.name">{{ work.name }}</span>{{ " " }}<span class="since">{{ work.since }}</span></span>
      </p>
      <p v-if="problem" :class="refusal || isProblem(shown) ? 'problem' : 'whatToDo'" role="alert">
        {{ problem }}
        <button v-if="other" type="button" class="link" @click="emit('open', other)">Open {{ other.title }}</button>
        <template v-else-if="otherAddress">It is in the terminal {{ otherAddress }}.</template>
      </p>
    </div>
    <div class="state">
      <p class="situation" :class="shown.tone">{{ shown.text }}</p>
      <div class="actions">
        <button type="button" :aria-label="`Show the conversation of ${bot.name}`" @click="showConversationOf(bot)">Conversation</button>
        <button v-if="own" type="button" :aria-label="`Open the terminal of ${bot.name}`" @click="emit('open', own)">Open</button>
        <button v-if="canRemove(bot)" type="button" :aria-label="`Write to ${bot.name}`" @click="emit('write')">Write</button>
        <button v-if="canTurnOn(bot)" type="button" :disabled="isSending" :aria-label="`Turn on ${bot.name}`" @click="emit('turnOn')">Turn on</button>
        <button v-if="canTurnOff(bot)" type="button" :disabled="isSending" :aria-label="`Turn off ${bot.name}`" @click="emit('turnOff')">Turn off…</button>
        <button v-if="bot.oldTerminal" type="button" :disabled="isSending" :aria-label="`Close the old terminal of ${bot.name}`" @click="emit('closeOld')">Close old terminal…</button>
        <button type="button" :aria-label="`Edit ${bot.name}`" @click="emit('edit')">Edit…</button>
        <button v-if="canRemove(bot)" type="button" :disabled="isSending" :aria-label="`Remove ${bot.name}`" @click="emit('remove')">Remove…</button>
      </div>
    </div>
    <slot />
  </li>
</template>
