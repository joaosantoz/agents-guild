<script setup lang="ts">
import { reactive, ref, watch } from "vue";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { createBot } from "./requests.ts";
import { instructionsText } from "./text.ts";

const { projects, agents, ask } = defineProps<{ readonly projects: TeamView["projects"]; readonly agents: TeamView["agents"]; readonly ask: Ask }>();
const emit = defineEmits<{ close: [notice: string | null] }>();

const fields = reactive({ project: projects[0]?.id ?? 0, name: "", agent: agents[0] ?? "", folder: "", description: "", reusesFolder: false });
const problem = ref("");
const wasRemovedBot = ref(false);
const isSending = ref(false);

watch(() => fields.folder, () => {
  wasRemovedBot.value = false;
  fields.reusesFolder = false;
});

async function send(): Promise<void> {
  isSending.value = true;
  const sent = await createBot(ask, { ...fields });
  isSending.value = false;
  if (sent.kind === "done") return emit("close", instructionsText(fields.name, sent.answer.instructions));
  problem.value = sent.refusal.message;
  wasRemovedBot.value ||= sent.refusal.code === "folder_of_removed_bot";
}
</script>

<template>
  <form aria-label="New bot" @submit.prevent="send">
    <fieldset :disabled="isSending">
      <label>
        Project
        <select v-model="fields.project" required>
          <option v-for="{ id, name } in projects" :key="id" :value="id">{{ name }}</option>
        </select>
      </label>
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
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="actions">
      <button type="submit" :disabled="isSending">Create bot</button>
      <button type="button" :disabled="isSending" @click="emit('close', null)">Close</button>
    </div>
  </form>
</template>
