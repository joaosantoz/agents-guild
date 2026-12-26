<script setup lang="ts">
import { computed } from "vue";
import type { BotView } from "../../contract/team.ts";
import { closedWarning } from "../conversation/during-work.ts";

// `isOn` is the choice of the whole project, which the settings change.
const { bot, isOn } = defineProps<{ readonly bot: BotView; readonly isOn: boolean }>();
const emit = defineEmits<{ change: [] }>();
const warning = computed(() => closedWarning(bot, isOn));
</script>

<template>
  <h3>Your messages</h3>
  <div class="ownMessages">
    <p v-if="warning">{{ warning }}</p>
    <p class="details">{{ isOn ? "Your messages enter during the work." : "Your messages wait for the end of the work." }} <button type="button" class="link" aria-label="Change it: when your messages reach a bot that works" @click="emit('change')">Change it</button></p>
  </div>
</template>
