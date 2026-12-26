<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from "vue";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { ignoreRepeat } from "../held-key.ts";
import Icon from "../Icon.vue";
import { accountNotice, goingOn } from "../limits/text.ts";
import { useTeamActions } from "../team/actions.ts";
import { useArchiving } from "../team/archiving.ts";
import BringBack from "../team/BringBack.vue";
import { goOnText, pauseText } from "../team/queue-text.ts";
import { changePause, closeRestore } from "../team/requests.ts";
import { noticeText } from "../team/restored.ts";
import { closedGuildText, closedGuildTitle } from "./closed-guild.ts";
import { failedCopyText, failedCopyTitle } from "./failed-copy.ts";

const { texts, team, created, now, isClosed, ask } = defineProps<{ readonly texts: readonly string[]; readonly team: TeamView | null; readonly created: readonly string[]; readonly now: number; readonly isClosed: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ see: [restore: number]; drop: [text: string]; openList: []; openUsage: []; lost: []; turnOn: [bot: number] }>();

const { isSending, refusalOf, send } = useTeamActions();
const { notice: archived, failed, forget } = useArchiving();
const archiveNotice = useTemplateRef("archiveNotice");
// "Turn on" takes the place of the button that brought the bot back.
watch(archived, async (next) => {
  if (!next || !archiveNotice.value?.contains(document.activeElement)) return;
  await nextTick();
  archiveNotice.value?.querySelector("button")?.focus();
});
const pause = computed(() => team?.queue.pause ?? null);
const pauseRefusal = computed(() => (pause.value ? refusalOf("resume") : null));
const restores = computed(() => (team?.restores ?? []).filter(({ isSeen }) => !isSeen));
// A new try that fails again can change only the reason, which a screen reader doesn't hear.
const copy = computed(() => (team?.failedCopy ? { text: failedCopyText(team.failedCopy, now), reason: team.failedCopy.reason } : null));
const limits = computed(() =>
  (team?.queue.limits ?? []).map((limit) => {
    const going = team ? goingOn(team, limit.bots) : 0;
    return { agent: limit.agent, key: `${limit.agent} ${limit.hasEnded} ${going > 0}`, text: accountNotice(limit, going, now) };
  }),
);
// The hour and the number of bots change by themselves, so a screen reader hears a limit only when it appears, when it ends, and when the bots stop or start to go on by themselves.
const spoken = computed((before?: ReadonlyMap<string, string>): ReadonlyMap<string, string> => new Map(limits.value.map(({ key, text }) => [key, before?.get(key) ?? text])));
const all = computed(() => [...texts, ...(team?.isGuildClosed ? [`${closedGuildTitle} ${closedGuildText}`] : []), ...(copy.value ? [`${failedCopyTitle} ${copy.value.text}`] : []), ...limits.value.map(({ text }) => text), ...(pauseRefusal.value ? [pauseRefusal.value.message] : []), ...restores.value.map((restore) => noticeText(restore, now)), ...created]);

const paused = useTemplateRef("paused");
function resume({ detail }: MouseEvent): void {
  if (detail < 2) void send("resume", () => changePause(ask, "go-on"));
}
// The button leaves with the pause, and the focus stays near it.
watch(() => Boolean(pause.value), async () => {
  if (!paused.value?.contains(document.activeElement)) return;
  await nextTick();
  emit("lost");
});
</script>

<template>
  <div v-if="pause" ref="paused" class="pausedTeam" :class="{ isClosed }">
    <p role="status" :class="{ hidden: isClosed }">{{ pauseText(pause, now) }}</p>
    <button type="button" :class="isClosed ? 'round' : 'small'" :aria-disabled="isSending || undefined" :aria-label="isClosed ? 'Paused. Resume' : undefined" :title="isClosed ? `Paused. ${goOnText(pause)}` : undefined" @keydown.enter="ignoreRepeat" @click="resume"><Icon v-if="isClosed" name="play" /><template v-else>{{ goOnText(pause) }}</template></button>
    <p v-if="pauseRefusal" role="alert" :class="{ hidden: isClosed }">{{ pauseRefusal.message }}</p>
  </div>
  <button v-if="isClosed && all.length" type="button" class="round someNotices" :title="all.join('\n')" :aria-label="`Open the list to see ${all.length === 1 ? '1 notice' : `${all.length} notices`}`" @click="emit('openList')"><span class="problem" /></button>
  <div class="listNotices" :class="{ hidden: isClosed }">
    <div role="status">
      <p v-for="text in texts" :key="text" class="notice">{{ text }}</p>
    </div>
    <div class="hidden" role="status" aria-atomic="false">
      <p v-if="team?.isGuildClosed">{{ closedGuildTitle }} {{ closedGuildText }}</p>
      <p v-if="copy" :key="copy.text">{{ failedCopyTitle }} {{ copy.text }}</p>
      <p v-for="[key, text] in spoken" :key="key">{{ text }}</p>
    </div>
    <div v-if="team?.isGuildClosed" class="notice failedCopy">
      <p class="problem">{{ closedGuildTitle }}</p>
      <p>{{ closedGuildText }}</p>
    </div>
    <div v-if="copy" class="notice failedCopy">
      <p class="problem">{{ failedCopyTitle }}</p>
      <p>{{ copy.text }}</p>
      <p class="details">Reason: {{ copy.reason }}</p>
    </div>
    <div v-for="{ agent, text } in limits" :key="agent" class="notice">
      <p>{{ text }}</p>
      <button type="button" class="link" @click="emit('openUsage')">Usage</button>
    </div>
    <div class="hidden" role="status">{{ archived?.text }}</div>
    <template v-if="!isClosed">
      <div v-if="archived" ref="archiveNotice" class="notice">
        <p aria-hidden="true">{{ archived.text }}</p>
        <div class="actions">
          <BringBack v-if="archived.kind === 'archived'" :bot="archived.bot" :name="archived.name" :is-connected="true" />
          <button v-else type="button" class="small" :disabled="isSending" @click="emit('turnOn', archived.bot)">Turn on</button>
          <button type="button" class="small" aria-label="Close the notice of the archive" @click="forget">Close</button>
        </div>
        <p v-if="failed.get(archived.bot)" class="problem" role="alert">{{ failed.get(archived.bot) }}</p>
      </div>
      <div v-for="restore in restores" :key="restore.id" class="notice">
        <p role="status">{{ noticeText(restore, now) }}</p>
        <div class="actions">
          <button type="button" class="small" @click="emit('see', restore.id)">See the messages</button>
          <button type="button" class="small" :disabled="isSending" :aria-label="`Close the notice of the copy ${restore.id}`" @click="send(`restore ${restore.id}`, () => closeRestore(ask, restore.id))">Close</button>
        </div>
        <p v-if="refusalOf(`restore ${restore.id}`)" class="problem" role="alert">{{ refusalOf(`restore ${restore.id}`)?.message }}</p>
      </div>
      <p v-for="text in created" :key="text" class="notice" role="status">{{ text }} <button type="button" class="link" @click="emit('drop', text)">Close</button></p>
    </template>
  </div>
</template>
