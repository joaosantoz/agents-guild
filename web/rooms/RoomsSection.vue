<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { roomRequests } from "./requests.ts";
import RoomForm from "./RoomForm.vue";
import RoomPanel from "./RoomPanel.vue";
import { isNew, see } from "./seen.ts";
import type { WantedRoom } from "./wanted.ts";

const { team, rooms, mark, isShown, wanted, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly rooms: readonly RoomView[] | null; readonly mark: string | null; readonly isShown: boolean; readonly wanted: WantedRoom | null; readonly ask: Ask }>();
const emit = defineEmits<{ seen: []; openCard: [label: CardLabel] }>();

const roomKey = "agents-guild.room";
const requests = roomRequests(ask);

const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const list = computed<readonly RoomView[] | null>((previous) => rooms ?? previous ?? null);
const chosen = ref(Number(localStorage.getItem(roomKey)) || null);
const prefixes = computed(() => (known.value?.projects ?? []).map(({ cardPrefix }) => cardPrefix));
const room = computed(() => list.value?.find(({ id }) => id === chosen.value) ?? null);
const isCreating = ref(false);
const seenTimes = ref(0);
const isVisible = ref(document.visibilityState === "visible");
const look = () => (isVisible.value = document.visibilityState === "visible");

const newRooms = computed(() => new Set(seenTimes.value >= 0 ? (list.value ?? []).filter((one) => isNew(one, localStorage)).map(({ id }) => id) : []));
const groups = computed(() => (known.value?.projects ?? []).map((project) => ({ ...project, rooms: (list.value ?? []).filter((one) => one.project === project.id) })));
const project = computed(() => groups.value.find(({ id }) => id === room.value?.project));

function choose(id: number): void {
  chosen.value = id;
  isCreating.value = false;
  localStorage.setItem(roomKey, String(id));
}

const panel = useTemplateRef("panel");
const wantedMessage = shallowRef<{ readonly message: number } | null>(null);

function pick(id: number): void {
  wantedMessage.value = null;
  choose(id);
}

watch(
  () => wanted,
  async (next) => {
    if (!next) return;
    choose(next.room);
    wantedMessage.value = next.message === null ? null : { message: next.message };
    await nextTick();
    (panel.value?.$el as HTMLElement | undefined)?.scrollIntoView({ block: "start" });
  },
  { immediate: true },
);

watch(
  () => [isShown && isVisible.value, room.value?.id, room.value?.lastMessage],
  () => {
    if (!isShown || !isVisible.value || !room.value) return;
    see(room.value, localStorage);
    seenTimes.value += 1;
    emit("seen");
  },
  { immediate: true },
);
document.addEventListener("visibilitychange", look);
onUnmounted(() => document.removeEventListener("visibilitychange", look));
</script>

<template>
  <section aria-labelledby="rooms-title">
    <header>
      <h2 id="rooms-title">Rooms</h2>
      <button v-if="known?.projects.length" type="button" @click="isCreating = true">New room</button>
    </header>
    <p v-if="!known || !list" class="problem" role="alert">The app can't read the rooms now.</p>
    <p v-else-if="!known.projects.length" class="empty">Create a project in Chats, and then its rooms.</p>
    <template v-else>
      <RoomForm v-if="isCreating" :projects="known.projects" :bots="known.bots" :requests="requests" @created="pick" @close="isCreating = false" />
      <template v-for="group in groups" :key="group.id">
        <h3>{{ group.name }}</h3>
        <ul v-if="group.rooms.length" class="roomList">
          <li v-for="one in group.rooms" :key="one.id">
            <button type="button" :aria-pressed="one.id === chosen" @click="pick(one.id)">{{ one.name }}<span v-if="newRooms.has(one.id)" class="attention"> new</span></button>
          </li>
        </ul>
        <p v-else class="empty">No rooms in this project.</p>
      </template>
      <RoomPanel v-if="room && project" ref="panel" :key="`${known.id} ${room.id}`" :team="known.id" :room="room" :bots="known.bots" :requests="requests" :wanted="wantedMessage" :prefixes="prefixes" :mark="mark" :project="project" :ask="ask" @open-card="(label) => emit('openCard', label)" />
    </template>
  </section>
</template>
