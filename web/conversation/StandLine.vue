<script setup lang="ts">
import type { BotView } from "../../contract/team.ts";
import type { Face } from "../bots/motion.ts";
import type { Mark } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { useTeamActions } from "../team/actions.ts";
import type { Stand } from "./stand.ts";

defineProps<{ readonly bot: BotView; readonly stand: Stand; readonly mark: Mark | null; readonly face: Face }>();
const emit = defineEmits<{ turnOn: []; showWork: [] }>();

const { isSending } = useTeamActions();
</script>

<template>
  <div class="stand">
    <BotPicture :bot="bot.id" :size="38" :mark="mark" :face="face" is-live />
    <p class="words">
      <span class="cut" role="status">{{ stand.isWork ? "" : stand.text }}</span>
      <button v-if="stand.isWork" type="button" class="link cut" title="Show the list in the profile" @click="emit('showWork')">{{ stand.text }}</button>
      <span v-if="stand.time" class="time">{{ stand.time }}</span>
    </p>
    <button v-if="stand.canTurnOn" type="button" class="small" :disabled="isSending" :aria-label="`Turn on ${bot.name}`" @click="emit('turnOn')">Turn on</button>
  </div>
</template>
