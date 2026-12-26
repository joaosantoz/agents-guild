<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef } from "vue";
import type { ReminderView } from "../../contract/reminders.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { momentText } from "../list/time.ts";
import { cancelReminder } from "../team/requests.ts";
import { createCancel } from "./cancel.ts";
import ReminderText from "./ReminderText.vue";
import { cancelLabel, cancelledText, dueText, waitText } from "./text.ts";

const { bot, isStopped, isPaused, isConnected, now, ask } = defineProps<{ readonly bot: BotView; readonly isStopped: boolean; readonly isPaused: boolean; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();

const after = (milliseconds: number, work: () => void) => {
  const timer = setTimeout(work, milliseconds);
  return () => clearTimeout(timer);
};
const { cancel, slowOne, rowsOf } = createCancel({ request: (reminder) => cancelReminder(ask, bot.id, reminder), after, cell: shallowRef });
const slow = computed(() => slowOne.value);
const rows = computed(() => rowsOf(bot.reminders ?? []));
const left = computed(() => rows.value.filter(({ isCancelled }) => !isCancelled));
const wait = computed(() => (left.value.length ? waitText(bot.name, bot.state.kind === "off", isPaused) : null));
const title = useTemplateRef("title");
const list = useTemplateRef("list");

async function press(reminder: ReminderView, { currentTarget }: Event): Promise<void> {
  if (!isConnected || !(await cancel(reminder))) return;
  const hadFocus = document.activeElement === currentTarget || document.activeElement === document.body;
  await nextTick();
  if (!hadFocus) return;
  const next = left.value.find((row) => row.reminder.dueAtMilliseconds >= reminder.dueAtMilliseconds) ?? left.value[0];
  const button = next && list.value?.querySelector<HTMLElement>(`[data-reminder="${next.reminder.id}"] .cancelReminder`);
  (button ?? title.value)?.focus();
}
</script>

<template>
  <template v-if="rows.length">
    <h3 id="reminders-of-bot" ref="title" tabindex="-1">Reminders</h3>
    <div class="part reminders">
      <p v-if="wait" class="details">{{ wait }}</p>
      <ul ref="list" aria-labelledby="reminders-of-bot">
        <li v-for="{ reminder, isCancelled, said } in rows" :key="reminder.id" :data-reminder="reminder.id">
          <template v-if="!isCancelled">
            <div class="reminderTop">
              <p><strong>{{ momentText(reminder.dueAtMilliseconds, now) }}</strong> <span class="details">· {{ dueText(reminder, now) }}</span></p>
              <button type="button" class="link cancelReminder" :aria-label="cancelLabel(reminder, bot.name, now)" :aria-disabled="!isConnected || slow === reminder.id" @click="press(reminder, $event)">Cancel</button>
            </div>
            <ReminderText :text="reminder.text" />
          </template>
          <p v-if="said?.isWarning" class="problem" role="alert">{{ said.text }}</p>
          <p class="details" role="status">{{ isCancelled ? cancelledText(bot.name, isStopped && !left.length) : said && !said.isWarning ? said.text : "" }}</p>
        </li>
      </ul>
    </div>
  </template>
</template>
