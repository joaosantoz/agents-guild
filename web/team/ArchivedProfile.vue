<script setup lang="ts">
import type { BotView } from "../../contract/team.ts";
import { drawings } from "../bots/drawings.ts";
import { useLook } from "../bots/looks.ts";
import type { Ask } from "../connection.ts";
import ImagesPart from "../images/ImagesPart.vue";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { useTeamActions } from "./actions.ts";
import { archivedAtText } from "./archive.ts";
import { useArchiving } from "./archiving.ts";
import BringBack from "./BringBack.vue";
import { canRemove } from "./text.ts";

const { bot } = defineProps<{ readonly bot: BotView; readonly row: BotRow; readonly project: string; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();
const { isSending, refusalOf, askToRemove } = useTeamActions();
const { failed } = useArchiving();
const look = useLook(() => bot.id);
</script>

<template>
  <div class="big">
    <BotPicture :bot="bot.id" :size="104" :mark="null" :face="row.face" />
    <h2>{{ bot.name }}</h2>
    <p class="details">{{ drawings[look.class].name }} · {{ drawings[look.class].work }}</p>
    <p class="details">{{ archivedAtText(bot.archivedAtMilliseconds ?? now, now) }}</p>
  </div>
  <div class="actions">
    <BringBack :bot="bot.id" :name="bot.name" :is-connected="isConnected" />
    <button v-if="canRemove(bot)" type="button" class="small" :disabled="isSending" :aria-label="`Remove ${bot.name}`" @click="askToRemove(bot)">Remove…</button>
  </div>
  <p v-if="failed.get(bot.id) ?? refusalOf(`bot ${bot.id}`)?.message" class="problem" role="alert">{{ failed.get(bot.id) ?? refusalOf(`bot ${bot.id}`)?.message }}</p>
  <template v-if="bot.description">
    <h3>Job</h3>
    <p class="part">{{ bot.description }}</p>
  </template>
  <h3>Runs on</h3>
  <dl class="part facts">
    <div><dt>Agent</dt><dd>{{ bot.agent }}</dd></div>
    <div class="folderRow"><dt>Folder</dt><dd>{{ bot.folder }}</dd></div>
    <div><dt>Project</dt><dd>{{ project }}</dd></div>
  </dl>
  <ImagesPart :owner="{ kind: 'bot', id: bot.id }" :name="bot.name" :ask="ask" />
</template>
