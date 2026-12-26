<script setup lang="ts">
import { computed, ref } from "vue";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ImagesPart from "../images/ImagesPart.vue";
import { removedImagesText, spaceOf } from "../images/space.ts";
import { lastChoice } from "../last-choice.ts";
import BotPicture from "../list/BotPicture.vue";
import RoomPicture from "../list/RoomPicture.vue";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import type { RoomRequests, Sent } from "./requests.ts";
import { removeText } from "./text.ts";
import { unsavedNames } from "./unsaved-names.ts";

const { room, bots, requests, ask } = defineProps<{ readonly room: RoomView; readonly bots: readonly BotView[]; readonly requests: RoomRequests; readonly ask: Ask }>();

const problem = ref("");
const name = computed({
  get: () => unsavedNames.get(room.id) ?? null,
  set: (text) => void (text === null ? unsavedNames.delete(room.id) : unsavedNames.set(room.id, text)),
});
const isRemoving = ref(false);
const imagesNote = ref("");
const projectBots = computed(() => bots.filter((bot) => bot.project === room.project));

async function isDone(request: Promise<Sent<null>>): Promise<boolean> {
  const sent = await request;
  problem.value = sent.kind === "done" ? "" : sent.message;
  return sent.kind === "done";
}

async function rename(): Promise<void> {
  if (name.value !== null && (await isDone(requests.rename(room.id, name.value)))) name.value = null;
}

// The question opens only after the answer, so the buttons never move under the mouse.
async function askToRemove(): Promise<void> {
  const isLast = lastChoice.hold();
  const space = await spaceOf(ask, { kind: "room", id: room.id });
  if (!isLast()) return;
  imagesNote.value = removedImagesText(space, "room");
  isRemoving.value = true;
}

async function remove(): Promise<void> {
  isRemoving.value = false;
  await isDone(requests.remove(room.id));
}

async function toggle(bot: number, box: HTMLInputElement): Promise<void> {
  const isMember = box.checked;
  if (!(await isDone(isMember ? requests.addMember(room.id, bot) : requests.removeMember(room.id, bot)))) box.checked = !isMember;
}
</script>

<template>
  <div class="big">
    <RoomPicture :members="room.members" :size="104" />
    <h2>{{ room.name }}</h2>
    <p class="details">{{ room.members.length === 1 ? "1 bot" : `${room.members.length} bots` }}</p>
  </div>
  <form v-if="name !== null" class="part rename" @submit.prevent="rename">
    <input v-model="name" aria-label="Name of the room" required maxlength="50" />
    <div class="actions">
      <button type="submit" class="small">Save</button>
      <button type="button" class="small" @click="name = null">Cancel</button>
    </div>
  </form>
  <div v-else class="actions">
    <button type="button" class="small" @click="name = room.name">Rename</button>
    <button type="button" class="small" @click="askToRemove">Remove…</button>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  <h3>Members</h3>
  <div class="part">
    <label v-for="bot in projectBots" :key="bot.id" class="member">
      <input type="checkbox" :checked="room.members.includes(bot.id)" @change="toggle(bot.id, $event.target as HTMLInputElement)" />
      <BotPicture :bot="bot.id" :size="26" />
      {{ bot.name }}{{ bot.state.kind === "off" ? " (off)" : "" }}
    </label>
    <p v-if="!projectBots.length" class="details">This project has no bots.</p>
  </div>
  <ImagesPart :owner="{ kind: 'room', id: room.id }" name="the room" :ask="ask" />
  <!-- The styles of the profile never reach the dialog. -->
  <Teleport to="body">
    <ConfirmDialog v-if="isRemoving" :title="`Remove ${room.name}?`" :warning="removeText(room)" :text="`The bots of the room stay in the team.${imagesNote}`" action="Remove" back="Keep it" :refusal="null" :is-sending="false" @confirm="remove" @close="isRemoving = false" />
  </Teleport>
</template>
