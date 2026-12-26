<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef } from "vue";
import type { BotView, TeamView } from "../../../contract/team.ts";
import type { Ask } from "../../connection.ts";
import { closeAtOnce } from "../close-at-once.ts";
import { createFolderChange, marksAfter, type Seen } from "./change.ts";
import OtherFolders from "./OtherFolders.vue";
import { type FolderRefusal, folderRequests } from "./requests.ts";
import { changeRefusalText, changeText, conversationPoint, doneText, markedPaths, otherPoints, refusalText, stillOnText } from "./text.ts";

const { bot, team, wasMissing, ask } = defineProps<{ readonly bot: BotView; readonly team: TeamView; readonly wasMissing: boolean; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ close: []; changed: [bot: number, text: string] }>();

const wait = (milliseconds: number) => new Promise<void>((resolve) => void setTimeout(resolve, milliseconds));
const change = createFolderChange({ requests: folderRequests((path, body) => ask(path, body), bot.id), folder: () => bot.folder, wait });

const dialog = useTemplateRef("dialog");
const field = useTemplateRef("field");
const title = useTemplateRef("title");
const folder = ref(bot.folder);
const reusesFolder = ref(false);
const wasRemovedBot = ref(false);
const seen = shallowRef<Seen | null>(null);
const marked = shallowRef<ReadonlySet<number>>(new Set());
const problem = ref("");
const isBusy = ref(false);
const isSlow = ref(false);

const stillOn = computed(() => stillOnText(bot));
const firstProblem = computed(() => stillOn.value ?? problem.value);
const isMissing = computed(() => wasMissing || seen.value?.look.isPresentThere === false);
const paths = computed(() => (seen.value ? markedPaths(seen.value.from, seen.value.look.folder) : null));
const conversation = computed(() => (seen.value ? conversationPoint(seen.value.look, bot.name) : null));
const points = computed(() => (seen.value ? otherPoints(seen.value.look, bot.name) : []));

onMounted(() => {
  dialog.value?.showModal();
  field.value?.focus();
  field.value?.setSelectionRange(folder.value.length, folder.value.length);
});

async function busy<Answer>(slowAfter: number, work: Promise<Answer>): Promise<Answer> {
  isBusy.value = true;
  problem.value = "";
  const timer = setTimeout(() => (isSlow.value = true), slowAfter);
  const answer = await work;
  clearTimeout(timer);
  isSlow.value = false;
  isBusy.value = false;
  return answer;
}

function edited(): void {
  problem.value = "";
  wasRemovedBot.value = false;
  reusesFolder.value = false;
}

async function next(): Promise<void> {
  if (isBusy.value || stillOn.value) return;
  const looked = await busy(300, change.look({ folder: folder.value.trim(), reusesFolder: reusesFolder.value }));
  if (!dialog.value?.open) return;
  if (looked.kind === "refused") {
    problem.value = refusalText(looked.refusal, bot.name);
    wasRemovedBot.value ||= looked.refusal.code === "folder_of_removed_bot";
    await nextTick();
    field.value?.focus();
    return;
  }
  marked.value = marksAfter(looked.seen.look, null);
  seen.value = looked.seen;
  await nextTick();
  title.value?.focus();
}

async function back(): Promise<void> {
  if (isBusy.value) return;
  seen.value = null;
  problem.value = "";
  await nextTick();
  field.value?.focus();
}

const nameOf = ({ bot: refused }: FolderRefusal): string => team.bots.find(({ id }) => id === refused)?.name ?? bot.name;

async function send(): Promise<void> {
  const current = seen.value;
  if (isBusy.value || !current) return;
  const sent = await busy(1000, change.change(current, marked.value));
  if (sent.kind === "changed") {
    emit("changed", bot.id, doneText(sent.count));
    return closeAtOnce(dialog.value);
  }
  if (sent.seen) {
    marked.value = marksAfter(sent.seen.look, { look: current.look, marked: marked.value });
    seen.value = sent.seen;
  }
  problem.value = changeRefusalText(sent.refusal, nameOf(sent.refusal), sent.refusal.bot !== null && sent.refusal.bot !== bot.id);
}

function leave(): void {
  if (seen.value) void back();
  else closeAtOnce(dialog.value);
}
</script>

<template>
  <dialog ref="dialog" class="folderDialog" aria-labelledby="folder-title" @cancel.prevent="leave" @close="emit('close')">
    <form v-if="!seen" @submit.prevent="next">
      <h2 id="folder-title">Change the folder of {{ bot.name }}</h2>
      <p class="details">Now: <span class="path">{{ bot.folder }}</span>{{ isMissing ? ", which isn't there anymore" : "" }}</p>
      <fieldset :disabled="isBusy">
        <label class="wide">
          New folder
          <input ref="field" v-model="folder" required spellcheck="false" autocapitalize="off" autocomplete="off" :aria-invalid="problem !== '' && !stillOn" aria-describedby="folder-help folder-problem" @input="edited" />
        </label>
        <p id="folder-help" class="details">A folder that exists, only for this bot. The app doesn't move or copy any file.</p>
        <label v-if="wasRemovedBot" class="wide check">
          <input v-model="reusesFolder" type="checkbox" />
          Use the folder of the removed bot again, with the files that are there
        </label>
      </fieldset>
      <p v-if="firstProblem" id="folder-problem" class="problem" role="alert">{{ firstProblem }}</p>
      <div class="actions">
        <button type="button" @click="closeAtOnce(dialog)">Cancel</button>
        <button type="submit" class="main" :disabled="isBusy || !isConnected || stillOn !== null || folder.trim() === bot.folder">{{ isSlow ? "Reading…" : "Next" }}</button>
      </div>
    </form>
    <template v-else>
      <h2 id="folder-title" ref="title" tabindex="-1">Change the folder of {{ bot.name }}?</h2>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <dl v-if="paths" class="folderPaths">
        <div v-for="(path, name) in paths" :key="name"><dt>{{ name === "from" ? "From" : "To" }}</dt><dd>{{ path.start }}<strong>{{ path.changed }}</strong>{{ path.end }}</dd></div>
      </dl>
      <ul class="folderPoints">
        <li v-if="conversation" :class="{ isLost: conversation.isLost }">{{ conversation.text }}</li>
        <li v-for="point in points" :key="point">{{ point }}</li>
      </ul>
      <OtherFolders v-if="seen.look.others" :others="seen.look.others" :team="team" :marked="marked" :is-locked="isBusy" @mark="(now) => (marked = now)" />
      <div class="actions">
        <button type="button" :aria-disabled="isBusy" @click="back">Back</button>
        <button type="button" class="main" :disabled="!isConnected" :aria-disabled="isBusy" @click="send">{{ isSlow ? "Changing…" : changeText(marked.size + 1) }}</button>
      </div>
    </template>
  </dialog>
</template>
