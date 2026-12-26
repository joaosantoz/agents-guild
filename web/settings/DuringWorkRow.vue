<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { lostText } from "../saving.ts";
import type { Ask } from "../connection.ts";
import { everyBotText, whenTheyEnterText } from "../conversation/during-work.ts";
import { setSendsDuringWork } from "../team/requests.ts";

const { project, name, isOn, isConnected, ask } = defineProps<{ readonly project: number; readonly name: string; readonly hasName: boolean; readonly isOn: boolean; readonly isConnected: boolean; readonly ask: Ask }>();

const id = useId();
// What was pressed, until the server says the same or refuses it.
const wanted = ref<boolean | null>(null);
const isSending = ref(false);
const problem = ref("");
const shown = computed(() => wanted.value ?? isOn);
watch(() => isOn, () => (wanted.value = null));

async function press(event: Event): Promise<void> {
  const pressed = event.target as HTMLInputElement;
  const next = pressed.checked;
  if (isSending.value || !isConnected) return void (pressed.checked = shown.value);
  isSending.value = true;
  problem.value = "";
  wanted.value = next;
  const sent = await setSendsDuringWork(ask, project, next);
  isSending.value = false;
  if (sent.kind === "done" && isOn !== next) return;
  wanted.value = null;
  pressed.checked = isOn;
  if (sent.kind === "refused") problem.value = sent.refusal.code === "no_answer" ? lostText : sent.refusal.message;
}
</script>

<template>
  <div class="settingRow">
    <label :for="id">
      <b>{{ hasName ? `Send during the work in ${name}` : "Send during the work" }}</b>
      <small :id="`${id}-text`">{{ whenTheyEnterText(shown) }} {{ everyBotText(name) }}</small>
    </label>
    <input :id="id" class="switch" type="checkbox" role="switch" :checked="shown" :aria-disabled="isSending || !isConnected || undefined" :aria-label="hasName ? `Send during the work in ${name}` : 'Send during the work'" :aria-describedby="`${id}-text`" @change="press" />
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  </div>
</template>
