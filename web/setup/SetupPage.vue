<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CreateSetupAnswer, TeamSetupAnswer } from "../../contract/team-setup.ts";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import BotPicture from "../list/BotPicture.vue";
import { hourText } from "../list/time.ts";
import { cardsOf, groupsOf, marksAfter, requestOf, type SetupCard } from "./choice.ts";
import { setupRequests } from "./requests.ts";
import SetupCards from "./SetupCards.vue";
import SetupDifferences from "./SetupDifferences.vue";
import SetupWriting from "./SetupWriting.vue";
import { barText, changedText, countText, instructionsText, leadLeftOutText, mistakesText, refusalText } from "./text.ts";

const { team, isShown, isConnected, ask } = defineProps<{ readonly team: TeamView; readonly isShown: boolean; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openProfile: [bot: number] }>();

type Created = { readonly bots: readonly (CreateSetupAnswer["bots"][number] & { readonly folder: string })[]; readonly left: readonly SetupCard[]; readonly leadsLeftOut: CreateSetupAnswer["leadsLeftOut"] };

const requests = setupRequests(ask);
const answer = shallowRef<TeamSetupAnswer | null>(null);
const readAt = ref(0);
const cards = shallowRef<readonly SetupCard[]>([]);
const marked = shallowRef<ReadonlySet<string>>(new Set());
const created = shallowRef<Created | null>(null);
const notice = ref("");
const problem = ref("");
const isReading = ref(false);
const isSending = ref(false);
const isSlow = ref(false);
const title = useTemplateRef("title");

const setup = computed(() => (answer.value?.kind === "read" ? answer.value : null));
const projects = computed(() => (setup.value ? groupsOf(cards.value, setup.value.projects) : []));
const request = computed(() => (setup.value ? requestOf(setup.value, cards.value, marked.value) : null));
const count = computed(() => request.value?.bots.length ?? 0);
const canMark = computed(() => cards.value.filter(({ stop }) => stop === null));
const areAllMarked = computed(() => canMark.value.every(({ key }) => marked.value.has(key)));
const isLocked = computed(() => isSending.value || !isConnected);
const hasBots = computed(() => team.bots.length > 0);
const bar = computed(() => barText({ isConnected, bots: count.value, projects: request.value?.projects.length ?? 0, categories: request.value?.categories.length ?? 0 }));
const nameOf = (bot: number): string => team.bots.find(({ id }) => id === bot)?.name ?? "another bot";

const isOf = ({ values }: SetupCard, { project, name }: { readonly project: string; readonly name: string }): boolean => values.project === project && values.name === name;

// Only the last reading counts.
let last = 0;
async function read(): Promise<void> {
  last += 1;
  const own = last;
  isReading.value = true;
  const timer = setTimeout(() => (isSlow.value = own === last), 300);
  const asked = await requests.read();
  clearTimeout(timer);
  if (own !== last) return;
  isReading.value = false;
  isSlow.value = false;
  problem.value = asked.kind === "refused" ? asked.refusal.message : "";
  if (asked.kind === "refused") return;
  readAt.value = Date.now();
  answer.value = asked.answer;
  const next = asked.answer.kind === "read" ? cardsOf(asked.answer, team.agents, nameOf) : [];
  marked.value = marksAfter(next, { cards: cards.value, marked: marked.value });
  cards.value = next;
}

async function readAgain(): Promise<void> {
  const wasCreated = created.value !== null;
  notice.value = "";
  created.value = null;
  await read();
  await nextTick();
  if (wasCreated && isShown) title.value?.focus();
}

watch(() => isShown, (isNow) => {
  if (isNow && !isSending.value) void readAgain();
}, { immediate: true });

function mark(key: string, isMarked: boolean): void {
  const next = new Set(marked.value);
  if (isMarked) next.add(key);
  else next.delete(key);
  marked.value = next;
}

const markAll = () => (marked.value = new Set(areAllMarked.value ? [] : canMark.value.map(({ key }) => key)));

async function create(): Promise<void> {
  if (!request.value || !count.value || isLocked.value) return;
  const [shown, wanted] = [cards.value, request.value];
  isSending.value = true;
  notice.value = "";
  // A reading that began before the click would show the bots of the click again.
  last += 1;
  isReading.value = false;
  isSlow.value = false;
  const asked = await requests.create(wanted);
  if (asked.kind === "refused") {
    notice.value = refusalText(asked.refusal);
    if (notice.value === changedText) await read();
    isSending.value = false;
    return;
  }
  created.value = {
    bots: asked.answer.bots.map((bot) => ({ ...bot, folder: shown.find((card) => isOf(card, bot))?.values.folder ?? "" })),
    leadsLeftOut: asked.answer.leadsLeftOut,
    left: shown.filter((card) => !asked.answer.bots.some((bot) => isOf(card, bot))),
  };
  isSending.value = false;
  await nextTick();
  if (!isShown) return;
  title.value?.scrollIntoView({ block: "nearest" });
  title.value?.focus();
}
</script>

<template>
  <section class="setup" aria-label="Team from a file" :aria-busy="isReading || isSending">
    <template v-if="created">
      <h2 ref="title" tabindex="-1">{{ countText(created.bots.length, "bot") }} created</h2>
      <p class="quiet">All of them are off, and none has a permission. Open a profile to give one, and to turn the bot on.</p>
      <ul class="setupMade">
        <li v-for="bot in created.bots" :key="bot.id">
          <BotPicture :bot="bot.id" :size="38" face="off" />
          <div><strong>{{ bot.name }}</strong><p class="quiet">{{ instructionsText(bot.instructions, bot.folder) }}</p></div>
          <button type="button" class="small" :aria-label="`Open the profile of ${bot.name}`" @click="emit('openProfile', bot.id)">Open profile</button>
        </li>
      </ul>
      <template v-if="created.leadsLeftOut.length">
        <h3>Without their lead</h3>
        <ul class="setupLeft"><li v-for="{ project, name, lead } in created.leadsLeftOut" :key="`${project}/${name}`"><strong>{{ name }}</strong><span class="quiet"> {{ leadLeftOutText(lead) }}</span></li></ul>
      </template>
      <template v-if="created.left.length">
        <h3>Not created</h3>
        <ul class="setupLeft"><li v-for="{ key, values, stop } in created.left" :key="key"><strong>{{ values.name }}</strong><span class="quiet"> {{ stop ?? "It wasn't marked." }}</span></li></ul>
      </template>
      <div class="setupTools"><button type="button" class="small" @click="readAgain">Back to the file</button></div>
    </template>
    <template v-else>
      <p v-if="answer && answer.kind !== 'none' && answer.warning" class="setupBox setupNote"><i aria-hidden="true">!</i><span>{{ answer.warning }}</span></p>
      <template v-if="!answer">
        <h2 ref="title" tabindex="-1">Team from a file</h2>
        <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
        <p v-else class="quiet" role="status">{{ isSlow ? "Reading the file…" : "" }}</p>
      </template>
      <template v-else-if="answer.kind === 'none'">
        <h2 ref="title" tabindex="-1">Team from a file</h2>
        <p class="quiet">A file can say which projects, categories and bots a team has, so another computer makes the same ones. This configuration has none.</p>
      </template>
      <template v-else-if="answer.kind === 'refused'">
        <h2 ref="title" tabindex="-1">The file can't be used yet</h2>
        <p class="quiet"><span class="setupFile">{{ answer.file }}</span> {{ mistakesText(answer.total) }}</p>
      </template>
      <template v-else>
        <h2 ref="title" tabindex="-1">{{ cards.length ? `${countText(cards.length, "bot")} in the file ${cards.length === 1 ? "isn't" : "aren't"} here` : "Everything in the file is already here" }}</h2>
        <p class="quiet">Read from <span class="setupFile">{{ answer.file }}</span> at {{ hourText(readAt) }}.<template v-if="cards.length"> Only what you mark is created. A folder without an AGENTS.md gets a first one.</template></p>
      </template>
      <div class="setupTools">
        <button type="button" class="small" :disabled="isLocked" @click="readAgain">Read again</button>
        <button v-if="canMark.length" type="button" class="small" :disabled="isLocked" @click="markAll">{{ areAllMarked ? "Mark none" : "Mark all" }}</button>
      </div>
      <p v-if="answer" class="quiet" role="status">{{ isSlow ? `Reading ${answer.kind === "none" ? "the configuration" : answer.file}…` : "" }}</p>
      <p v-if="answer && problem" class="problem" role="alert">{{ problem }}</p>
      <p v-if="notice" class="setupBox setupNote" role="alert"><i aria-hidden="true">!</i><span>{{ notice }}</span></p>
      <div v-if="answer?.kind === 'none'" class="setupBox">
        <p>Write in <code>config.local.json</code> where it is, start the server again, and read again:</p>
        <pre>"team": { "setup": "team.json" }</pre>
        <p class="quiet">The path begins at the folder of the configuration.</p>
      </div>
      <template v-else-if="answer?.kind === 'refused'">
        <ul class="setupProblems"><li v-for="text in answer.problems" :key="text">{{ text }}</li></ul>
        <p v-if="answer.total > answer.problems.length">and {{ answer.total - answer.problems.length }} more. Correct these first, and read the file again.</p>
      </template>
      <SetupCards v-else-if="cards.length" :projects="projects" :marked="marked" :is-locked="isLocked" @mark="mark" />
      <SetupDifferences v-if="setup" :setup="setup" />
      <SetupWriting v-if="answer && hasBots" :requests="requests" :is-connected="isConnected" />
      <div v-if="cards.length" class="setupBar">
        <p role="status">{{ bar }}</p>
        <button type="button" class="main" :disabled="!isConnected || !count" :aria-disabled="isSending" @click="create">{{ count ? `Create ${countText(count, "bot")}` : "Create" }}</button>
      </div>
    </template>
  </section>
</template>
