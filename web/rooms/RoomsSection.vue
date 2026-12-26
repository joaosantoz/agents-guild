<script setup lang="ts">
import { computed } from "vue";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import ListRow from "../list/ListRow.vue";
import { roomRow } from "../list/room-row.ts";

const { rooms, bots, project, now } = defineProps<{ readonly rooms: readonly RoomView[]; readonly bots: readonly BotView[]; readonly project: number | null; readonly newRooms: ReadonlySet<number>; readonly now: number }>();
const emit = defineEmits<{ open: [room: number]; create: [] }>();

const nameOf = (bot: number): string => bots.find(({ id }) => id === bot)?.name ?? "A removed bot";
const shown = computed(() => rooms.filter((room) => room.project === project).map((room) => ({ room, ...roomRow(room, nameOf, now) })));
</script>

<template>
  <section class="rooms" aria-label="Rooms">
    <button v-if="project !== null" type="button" @click="emit('create')">New room</button>
    <p v-if="!shown.length" class="details">No rooms yet.</p>
    <ul v-else>
      <li v-for="{ room, text, when } in shown" :key="room.id">
        <ListRow :name="room.name" :state="newRooms.has(room.id) ? 'new' : ''" :text="text" :right="when" :right-spoken="when" :icon="null" :bot="null" :members="room.members.join(' ')" :mark="newRooms.has(room.id) ? 'new' : null" face="awake" :is-chosen="false" :is-strong="false" :is-closed="false" @open="emit('open', room.id)" />
      </li>
    </ul>
  </section>
</template>
