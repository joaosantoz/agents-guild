<script setup lang="ts">
import { computed } from "vue";
import type { BotView, TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { cancelQuestion, cardEndText } from "../limits/text.ts";
import { keyOf, useTeamActions } from "./actions.ts";
import { lostRemindersText } from "../reminders/text.ts";
import { canArchive } from "./archive.ts";
import { useArchiving } from "./archiving.ts";
import ConfirmDialog from "./ConfirmDialog.vue";
import { cancelText, deliveryText, giveUpText, sendAgainText } from "./queue-text.ts";
import { cancelDelivery, changeBot, changeTry, closeLeftOver, closeOldTerminal, sendAgainAfterWarning, sendRestored } from "./requests.ts";
import { sendRestoredText } from "./restored.ts";
import { botWarning, interruptionText, oldTerminalQuestion } from "./text.ts";

const { team, rows, areAgentsLive, now, ask } = defineProps<{ readonly team: TeamView; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly now: number; readonly ask: Ask }>();

const deliveryQuestions = {
  cancel: { title: (name: string) => `Cancel this message to ${name}?`, warning: cancelText, action: "Cancel message", request: cancelDelivery },
  sendAgain: { title: (name: string) => `Send this message to ${name} again?`, warning: sendAgainText, action: "Send again", request: sendAgainAfterWarning },
  giveUp: { title: (name: string) => `Give up this message to ${name}?`, warning: giveUpText, action: "Give up", request: (asking: Ask, delivery: number) => changeTry(asking, delivery, "give-up") },
} as const;

const { question, work, openCards, startsNote, imagesNote, isSending, refusalOf, send, closeQuestion } = useTeamActions();
const archiving = useArchiving();
const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const prefixOf = ({ project }: BotView) => team.projects.find(({ id }) => id === project)?.cardPrefix ?? "";
const botAt = (bot: number) => team.bots.find(({ id }) => id === bot) ?? null;

const asked = computed(() => {
  const current = question.value;
  if (!current) return null;
  if (current.kind === "close") {
    const { address } = current.terminal;
    return { title: `Close the terminal ${address}?`, warning: interruptionText(rowAt(address), areAgentsLive), text: "This terminal belonged to a bot of the team, and no bot uses it now. The program in it ends.", action: "Close terminal" };
  }
  if (current.kind === "sendRestored") {
    const { line } = current;
    return { title: `Send this message to ${line.bot} again?`, warning: sendRestoredText(line.botId === null ? null : botAt(line.botId)), text: line.text, action: "Send again", back: "Keep it" };
  }
  if (current.kind === "closeOld") {
    const { address } = current.terminal;
    return { ...oldTerminalQuestion(botAt(current.bot.id) ?? current.bot, address), warning: interruptionText(rowAt(address), areAgentsLive) };
  }
  const { id, name } = current.bot;
  if ("delivery" in current) {
    const { title, warning, action } = deliveryQuestions[current.kind];
    const delivery = team.queue.bots.find(({ bot }) => bot === id)?.deliveries.find((open) => open.id === current.delivery.id) ?? null;
    const way = current.kind === "sendAgain" ? null : current.kind;
    const ofLimit = delivery && way && cancelQuestion(way, delivery, name, prefixOf(current.bot));
    const cardEnd = delivery && way ? cardEndText(way, delivery, prefixOf(current.bot)) : "";
    if (ofLimit) return { ...ofLimit, title: deliveryQuestions.cancel.title(name), text: deliveryText(delivery ?? current.delivery, now).text, action: deliveryQuestions.cancel.action };
    return { title: title(name), warning: `${warning(delivery)}${cardEnd}`, text: deliveryText(delivery ?? current.delivery, now).text, action, back: "Keep it" };
  }
  const warning = botWarning(botAt(id) ?? current.bot, rows, areAgentsLive);
  if (current.kind === "turnOff") return { title: `Turn off ${name}?`, warning, text: "Its terminal closes. The next time, it goes on with the same conversation.", action: "Turn off" };
  return { title: `Remove ${name}?`, warning, text: `It leaves the team and its terminal closes. Its folder and the files in it stay.${lostRemindersText(botAt(id) ?? current.bot)}${imagesNote.value}`, action: "Remove" };
});

function archiveInstead(bot: number): void {
  closeQuestion();
  void archiving.ask(bot);
}

function confirm(): void {
  const current = question.value;
  if (!current) return;
  void send(keyOf(current), () => {
    if (current.kind === "close") return closeLeftOver(ask, current.terminal);
    if (current.kind === "closeOld") return closeOldTerminal(ask, current.bot.id, current.terminal);
    if (current.kind === "sendRestored") return sendRestored(ask, current.line.delivery);
    if ("delivery" in current) return deliveryQuestions[current.kind].request(ask, current.delivery.id);
    return changeBot(ask, current.bot.id, current.kind === "turnOff" ? "stop" : "remove");
  });
}
</script>

<template>
  <ConfirmDialog
    v-if="question && asked"
    :key="`${question.kind} ${keyOf(question)}`"
    :title="asked.title"
    :warning="asked.warning"
    :work="work"
    :open-cards="openCards"
    :note="startsNote"
    :text="asked.text"
    :action="asked.action"
    :back="asked.back"
    :refusal="refusalOf(keyOf(question))?.message ?? null"
    :is-sending="isSending"
    @confirm="confirm"
    @close="closeQuestion"
  >
    <template v-if="question.kind === 'remove' && canArchive(botAt(question.bot.id) ?? question.bot)" #after>
      <p>To keep everything and use it again later, archive it. <button type="button" class="link" @click="archiveInstead(question.bot.id)">Archive</button></p>
    </template>
  </ConfirmDialog>
</template>
