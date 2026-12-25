<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from "vue";
import type { TeamView } from "../../contract/team.ts";
import { type Choice, lookOf } from "../bots/choice.ts";
import LookChoice from "../bots/LookChoice.vue";
import BotPicture from "../list/BotPicture.vue";
import type { Ask } from "../connection.ts";
import { lastChoice } from "../last-choice.ts";
import { createBot } from "./requests.ts";
import { instructionsText } from "./text.ts";

const { project, agents, nextNumber, ask } = defineProps<{ readonly project: TeamView["projects"][number]; readonly agents: TeamView["agents"]; readonly nextNumber: number; readonly ask: Ask }>();
const emit = defineEmits<{ close: [notice: string | null, created?: { readonly bot: number; readonly isLastChoice: boolean }] }>();

const fields = reactive({ name: "", agent: agents[0] ?? "", folder: "", description: "", reusesFolder: false });
// Without a choice nothing is sent, and the server follows the number of the bot.
const chosen = shallowRef<Choice>({});
const look = computed(() => lookOf(nextNumber, null, chosen.value));
const problem = ref("");
const wasRemovedBot = ref(false);
const isSending = ref(false);

watch(() => fields.folder, () => {
  wasRemovedBot.value = false;
  fields.reusesFolder = false;
});

async function send(): Promise<void> {
  const isLast = lastChoice.hold();
  isSending.value = true;
  const sent = await createBot(ask, { ...fields, ...chosen.value, project: project.id });
  isSending.value = false;
  if (sent.kind === "done") return emit("close", instructionsText(fields.name, sent.answer.instructions), { bot: sent.answer.id, isLastChoice: isLast() });
  problem.value = sent.refusal.message;
  wasRemovedBot.value ||= sent.refusal.code === "folder_of_removed_bot";
}
</script>

<template>
  <form :aria-label="`New bot in ${project.name}`" @submit.prevent="send">
    <p class="details">New bot in <strong>{{ project.name }}</strong></p>
    <fieldset :disabled="isSending">
      <label>
        Agent
        <select v-model="fields.agent" required>
          <option v-for="name in agents" :key="name">{{ name }}</option>
        </select>
      </label>
      <label>
        Name
        <input v-model.trim="fields.name" required maxlength="50" spellcheck="false" autocapitalize="off" />
      </label>
      <label class="wide">
        Folder
        <input v-model.trim="fields.folder" required placeholder="/home/me/bots/ant" spellcheck="false" autocapitalize="off" />
        <span class="details">A folder that exists, only for this bot. Its instructions go there.</span>
      </label>
      <label class="wide">
        What it does
        <textarea v-model.trim="fields.description" maxlength="300" rows="2"></textarea>
        <span class="details">The other bots of the project see this text.</span>
      </label>
      <label v-if="wasRemovedBot" class="wide check">
        <input v-model="fields.reusesFolder" type="checkbox" />
        Use the folder of the removed bot again, with the files that are there
      </label>
    </fieldset>
    <div class="newLook">
      <BotPicture :bot="nextNumber" :size="52" :look="look" />
      <LookChoice :bot="nextNumber" :look="look" :is-locked="isSending" @choose="(choice) => (chosen = { ...chosen, ...choice })" />
    </div>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="actions">
      <button type="submit" :disabled="isSending">Create bot</button>
      <button type="button" :disabled="isSending" @click="emit('close', null)">Cancel</button>
    </div>
  </form>
</template>
