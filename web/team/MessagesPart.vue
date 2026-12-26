<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import { lostText } from "../board/permissions.ts";
import type { Ask } from "../connection.ts";
import { choiceText, everyBotText } from "../conversation/during-work.ts";
import { setSendsDuringWork } from "./requests.ts";

// `isOn` is the choice of the whole project.
const { bot, project, isOn, isConnected, ask } = defineProps<{ readonly bot: BotView; readonly project: string; readonly isOn: boolean; readonly isConnected: boolean; readonly ask: Ask }>();

const id = useId();
const box = useTemplateRef("box");
const isSending = ref(false);
const problem = ref("");
const text = computed(() => choiceText(bot, isOn));

// The box shows what the server said, never what was only pressed.
async function press(event: Event): Promise<void> {
  const pressed = event.target as HTMLInputElement;
  const isWanted = pressed.checked;
  pressed.checked = isOn;
  if (isSending.value) return;
  isSending.value = true;
  problem.value = "";
  const sent = await setSendsDuringWork(ask, bot.project, isWanted);
  if (sent.kind === "refused") problem.value = sent.refusal.code === "no_answer" ? lostText : sent.refusal.message;
  isSending.value = false;
  await nextTick();
  // A box that is disabled loses the focus.
  if (!document.activeElement || document.activeElement === document.body) box.value?.focus();
}
</script>

<template>
  <h3 :id="`${id}-title`">Your messages</h3>
  <div class="part boardPermissions" role="group" :aria-labelledby="`${id}-title`">
    <div>
      <label class="check">
        <input ref="box" type="checkbox" :checked="isOn" :disabled="!isConnected || isSending || bot.state.kind === 'removing'" :aria-describedby="`${id}-text`" @change="press" />
        Send during the work
      </label>
      <div :id="`${id}-text`">
        <p :class="{ details: !text.isWarning }">{{ text.text }}</p>
        <p class="details">{{ everyBotText(project) }}</p>
      </div>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    </div>
  </div>
</template>
