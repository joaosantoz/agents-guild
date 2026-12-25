<script setup lang="ts">
import { computed, ref } from "vue";
import type { BotView, TeamView } from "../../contract/team.ts";
import { lastChoice } from "../last-choice.ts";
import type { RoomRequests } from "./requests.ts";

const { project, bots, requests } = defineProps<{ readonly project: TeamView["projects"][number]; readonly bots: readonly BotView[]; readonly requests: RoomRequests }>();
const emit = defineEmits<{ created: [room: number, isLastChoice: boolean]; close: [] }>();

const name = ref("");
const members = ref<number[]>([]);
const problem = ref("");
const isSending = ref(false);
const projectBots = computed(() => bots.filter((bot) => bot.project === project.id));

async function create(): Promise<void> {
  if (isSending.value) return;
  const isLast = lastChoice.hold();
  isSending.value = true;
  const chosen = projectBots.value.filter(({ id }) => members.value.includes(id)).map(({ id }) => id);
  const sent = await requests.create({ project: project.id, name: name.value, members: chosen });
  isSending.value = false;
  if (sent.kind === "done") emit("created", sent.answer.id, isLast());
  else problem.value = sent.message;
}
</script>

<template>
  <form class="roomForm" :aria-label="`New room in ${project.name}`" @submit.prevent="create">
    <p class="details">New room in <strong>{{ project.name }}</strong></p>
    <label>Name <input v-model="name" :readonly="isSending" required maxlength="50" /></label>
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
