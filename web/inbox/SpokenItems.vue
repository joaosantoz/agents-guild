<script setup lang="ts">
import { shallowRef, watch } from "vue";
import type { InboxView } from "../../contract/inbox.ts";
import type { TeamView } from "../../contract/team.ts";
import { createNotices, type Notice } from "./new-items.ts";

const { inbox, team } = defineProps<{ readonly inbox: InboxView | null; readonly team: TeamView | null }>();

const spoken = shallowRef<Notice | null>(null);
const told = new Map<string, string>();

// The same items as in the notices of the system, but what this page said is known only by this page.
const look = createNotices({
  storage: () => ({ getItem: (key) => told.get(key) ?? null, setItem: (key, value) => void told.set(key, value) }),
  isInUse: () => false,
  isAllowed: () => true,
  after: (milliseconds, work) => void setTimeout(work, milliseconds),
  show: (notice) => (spoken.value = notice),
});
watch(() => [inbox, team] as const, () => {
  if (inbox && team) look({ team: team.id, inbox, nameOf: (bot) => team.bots.find(({ id }) => id === bot)?.name ?? null });
}, { immediate: true });
</script>

<template>
  <p class="hidden" role="status"><span v-if="spoken" :key="spoken.tag">{{ spoken.title }}: {{ spoken.body }}</span></p>
</template>
