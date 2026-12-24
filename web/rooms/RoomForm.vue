<script setup lang="ts">
import { computed, ref } from "vue";
import type { BotView, TeamView } from "../../contract/team.ts";
import type { RoomRequests } from "./requests.ts";

const { projects, bots, requests } = defineProps<{ readonly projects: TeamView["projects"]; readonly bots: readonly BotView[]; readonly requests: RoomRequests }>();
const emit = defineEmits<{ created: [room: number]; close: [] }>();

const project = ref(projects[0]?.id ?? 0);
const name = ref("");
const members = ref<number[]>([]);
const problem = ref("");
const isSending = ref(false);
const projectBots = computed(() => bots.filter((bot) => bot.project === project.value));

async function create(): Promise<void> {
  if (isSending.value) return;
  isSending.value = true;
  const chosen = projectBots.value.filter(({ id }) => members.value.includes(id)).map(({ id }) => id);
  const sent = await requests.create({ project: project.value, name: name.value, members: chosen });
  isSending.value = false;
  if (sent.kind === "done") emit("created", sent.answer.id);
  else problem.value = sent.message;
}
</script>

<template>
  <form class="roomForm" @submit.prevent="create">
    <label>Project
      <select v-model="project">
        <option v-for="{ id, name: projectName } in projects" :key="id" :value="id">{{ projectName }}</option>
      </select>
    </label>
    <label>Name <input v-model="name" required maxlength="50" /></label>
    <fieldset>
      <legend>Bots</legend>
      <label v-for="bot in projectBots" :key="bot.id" class="member"><input v-model="members" type="checkbox" :value="bot.id" /> {{ bot.name }}</label>
      <p v-if="!projectBots.length" class="empty">This project has no bots.</p>
    </fieldset>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div class="tools">
      <button type="submit" :disabled="isSending">Create room</button>
      <button type="button" @click="emit('close')">Cancel</button>
    </div>
  </form>
</template>
