<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef } from "vue";
import type { BotView, CategoryChangeView, ProjectCategoriesView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { drawings } from "../bots/drawings.ts";
import LookChoice from "../bots/LookChoice.vue";
import { useLook, useLooks } from "../bots/looks.ts";
import type { BotRow } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import PinRow from "../list/PinRow.vue";
import LeadRow from "../chart/LeadRow.vue";
import CategoryRow from "../categories/CategoryRow.vue";
import ImagesPart from "../images/ImagesPart.vue";
import RemindersPart from "../reminders/RemindersPart.vue";
import { useOldModels } from "../old/models.ts";
import { needsChoice } from "../old/text.ts";
import { useTeamActions } from "./actions.ts";
import { canArchive } from "./archive.ts";
import { useArchiving } from "./archiving.ts";
import { shownWork } from "./background.ts";
import { stoppedByOf, turnedOffAt } from "./bot-orders.ts";
import BotOrders from "./BotOrders.vue";
import MessagesPart from "./MessagesPart.vue";
import BoardPermissions from "./BoardPermissions.vue";
import ChangeLine from "./ChangeLine.vue";
import { jobChange, lookChange } from "./changes.ts";
import CommandRow from "./CommandRow.vue";
import DetailsDialog from "./DetailsDialog.vue";
import { useFolderChanges } from "./folder/asked.ts";
import FolderRow from "./folder/FolderRow.vue";
import { saysMissing } from "./folder/text.ts";
import MemoryRow from "./MemoryRow.vue";
import ModelRow from "./model/ModelRow.vue";
import { changeBot, undoChange } from "./requests.ts";
import { canRemove, canTurnOff, canTurnOn } from "./text.ts";
import { createUndo } from "./undo.ts";
import WorkList from "./WorkList.vue";

const { bot, bots, row, areAgentsLive, now, ask } = defineProps<{ readonly bot: BotView; readonly bots: readonly BotView[]; readonly project: string; readonly sendsDuringWork: boolean | null; readonly isOnlyProject: boolean; readonly categories: ProjectCategoriesView | null; readonly categoryChanges: readonly CategoryChangeView[]; readonly mark: string | null; readonly row: BotRow; readonly agent: AgentRow | null; readonly areAgentsLive: boolean; readonly isConnected: boolean; readonly isPaused: boolean; readonly now: number; readonly ask: Ask }>();

const emit = defineEmits<{ choose: []; categories: [] }>();

const { isSending, refusalOf, send, show, askToRemove } = useTeamActions();
const folderChanges = useFolderChanges();
const archiving = useArchiving();
const looks = useLooks();
const look = useLook(() => bot.id);
const isEditing = ref(false);
const edit = useTemplateRef("edit");
const change = computed(() => bot.descriptionChange && jobChange(bot.descriptionChange, bot.id, now));
const undoOf = (lookAt: string, version: () => number) => createUndo({ send: (id, from) => undoChange(ask, id, from), version, lookAt, wait: (milliseconds) => new Promise((resolve) => void setTimeout(resolve, milliseconds)), cell: shallowRef });
const undoing = undoOf("the text", () => bot.descriptionVersion);
const top = useTemplateRef("top");
const changedLook = computed(() => bot.lookChange && lookChange(bot.lookChange, bot.id, now));
const undoingLook = undoOf("the bot", () => bot.look.version);
const stoppedBy = computed(() => stoppedByOf(bot));
const work = computed(() => shownWork(bot, areAgentsLive, now));
const isWithoutWork = computed(() => areAgentsLive && bot.state.kind !== "off" && bot.background.kind === "known" && !bot.background.total);
const oldModels = useOldModels();
const old = oldModels.of(bot.id);
const choose = computed(() => {
  if (old.isSending.value || !bot.canChooseConversation || !old.hasChoice()) return null;
  if (bot.state.kind === "off") return "Choose a conversation";
  return oldModels.factsOf(bot.id)?.isWorking === false ? "Choose another conversation" : null;
});
const isReadingFolder = computed(() => bot.canChooseConversation && old.reading.value.kind === "notRead");
const isChangingModel = computed(() => bot.model.change?.kind === "changing");
const refusal = computed(() => refusalOf(`bot ${bot.id}`) ?? refusalOf(`old terminal ${bot.id}`));

async function turnOn(): Promise<void> {
  await send(`bot ${bot.id}`, () => changeBot(ask, bot.id, "start"));
  if (needsChoice(refusalOf(`bot ${bot.id}`)?.code ?? "", bot)) void old.read();
}
</script>

<template>
  <div ref="top" class="big">
    <BotPicture :bot="bot.id" :size="104" :mark="row.mark === 'new' ? null : row.mark" :face="row.face" is-live />
    <h2>{{ bot.name }}</h2>
    <p class="details">{{ drawings[look.class].name }} · {{ drawings[look.class].work }}</p>
    <p class="details">{{ row.state === "New answer" ? "Stopped" : row.state }}<template v-if="row.elapsed"> · {{ row.elapsed }}</template></p>
    <LookChoice :bot="bot.id" :look="look" :is-locked="!isConnected" @choose="(choice) => looks?.choose(bot.id, choice)">
      <p v-if="looks?.failedOf(bot.id)" class="problem" role="alert">Not saved. <button type="button" class="link" :disabled="!isConnected" @click="looks.tryAgain(bot.id)">Try again</button>.</p>
    </LookChoice>
    <ChangeLine :change="changedLook" :of="`the look of ${bot.name}`" :problem="undoingLook.problem.value" :is-locked="!isConnected || undoingLook.isSlow.value" :undo="undoingLook.undo" :next="() => top?.querySelector('summary')" />
  </div>
  <div class="actions">
    <button ref="edit" type="button" class="small" :aria-label="`Edit ${bot.name}`" @click="isEditing = true">Edit…</button>
    <button v-if="canTurnOn(bot) && !isChangingModel && !choose && !old.isSending.value && !isReadingFolder" type="button" class="small" :disabled="isSending" :aria-label="`Turn on ${bot.name}`" @click="turnOn">Turn on</button>
    <button v-if="choose && !isChangingModel" type="button" class="small" @click="emit('choose')">{{ choose }}</button>
    <button v-if="canTurnOff(bot) && !isChangingModel" type="button" class="small" :disabled="isSending" :aria-label="`Turn off ${bot.name}`" @click="show({ kind: 'turnOff', bot })">Turn off…</button>
    <button v-if="bot.oldTerminal" type="button" class="small" :disabled="isSending" :aria-label="`Close the old terminal of ${bot.name}`" @click="show({ kind: 'closeOld', bot, terminal: bot.oldTerminal })">Close old terminal…</button>
    <button v-if="canArchive(bot) && !isChangingModel" type="button" class="small" :disabled="isSending || !isConnected" :aria-label="`Archive ${bot.name}`" @click="archiving.ask(bot.id)">Archive…</button>
    <button v-if="canRemove(bot) && !isChangingModel" type="button" class="small" :disabled="isSending" :aria-label="`Remove ${bot.name}`" @click="askToRemove(bot)">Remove…</button>
  </div>
  <p v-if="refusal" class="problem" role="alert">{{ refusal.message }}<template v-if="saysMissing(bot, refusal)">{{ " " }}<button type="button" class="link" @click="folderChanges.ask(bot.id, true)">Change folder…</button></template></p>
  <p v-if="stoppedBy" class="turnedOff">{{ turnedOffAt(stoppedBy, now) }}</p>
  <template v-if="bot.description">
    <h3>Job</h3>
    <p class="part">{{ bot.description }}</p>
  </template>
  <ChangeLine :change="change" :of="`the job of ${bot.name}`" :problem="undoing.problem.value" :is-locked="!isConnected || undoing.isSlow.value" :undo="undoing.undo" :next="() => edit" />
  <LeadRow :bot="bot" :bots="bots" :is-connected="isConnected" :now="now" :ask="ask" />
  <template v-if="!isWithoutWork">
    <h3 id="work-of-bot" tabindex="-1">In the background</h3>
    <p v-if="work.kind === 'text'" class="part">{{ work.text }}</p>
    <div v-else class="part">
      <WorkList :lines="[...work.first, ...work.rest]" />
      <p v-if="work.unlisted" class="details">and {{ work.unlisted }} more</p>
    </div>
  </template>
  <RemindersPart :bot="bot" :is-stopped="row.state === 'Stopped' || row.state === 'New answer'" :is-paused="isPaused" :is-connected="isConnected" :now="now" :ask="ask" />
  <h3>Runs on</h3>
  <dl class="part facts">
    <div><dt>Agent</dt><dd>{{ bot.agent }}</dd></div>
    <ModelRow :bot="bot" :row="agent" :now="now" :ask="ask" />
    <FolderRow :bot="bot" />
    <MemoryRow :key="bot.folder" :bot="bot.id" :ask="ask" />
    <div><dt>Project</dt><dd>{{ project }}</dd></div>
    <CommandRow :bot="bot" />
  </dl>
  <template v-if="categories">
    <h3>In the list</h3>
    <CategoryRow :bot="bot" :view="categories" :changes="categoryChanges" :now="now" :is-connected="isConnected" :ask="ask" @change="emit('categories')" />
    <PinRow :bot="bot" :bots="bots" :project="isOnlyProject ? null : project" :is-connected="isConnected" :ask="ask" />
  </template>
  <ImagesPart :owner="{ kind: 'bot', id: bot.id }" :name="bot.name" :ask="ask" />
  <MessagesPart v-if="sendsDuringWork !== null && bot.duringWork" :bot="bot" :project="project" :is-on="sendsDuringWork" :is-connected="isConnected" :ask="ask" />
  <BoardPermissions :bot="bot" :bots="bots" :project="project" :mark="mark" :is-connected="isConnected" :now="now" :ask="ask" />
  <BotOrders :bot="bot" :is-connected="isConnected" :now="now" :ask="ask" />
  <!-- The styles of the profile never reach the dialog. -->
  <Teleport to="body">
    <DetailsDialog v-if="isEditing" :bot="bot" :ask="ask" @close="isEditing = false" />
  </Teleport>
</template>
