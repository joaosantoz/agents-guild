<script setup lang="ts">
import { computed, defineAsyncComponent, onUnmounted, ref, shallowRef, watch } from "vue";
import type { SearchResult } from "../contract/search.ts";
import type { ApplicationState } from "../contract/state.ts";
import AgentList from "./agents/AgentList.vue";
import { attentionText, receivedTimes, rowsOf, type AgentRow, type ReceivedTimes } from "./agents/rows.ts";
import { saveSeenTurns, storedTurns, type SeenTurns } from "./agents/seen.ts";
import { askServer, followServer, serverAt, type Connection } from "./connection.ts";
import { chosenBot, showConversationOf } from "./conversation/chosen.ts";
import { dropOldDrafts, type LiveOwners } from "./drafts.ts";
import InboxSection from "./inbox/InboxSection.vue";
import type { Place } from "./inbox/lines.ts";
import { waitingText } from "./inbox/tabs.ts";
import { noticesOf } from "./notices.ts";
import { isNew, saveTab, storedTab, type Tab } from "./rooms/seen.ts";
import type { WantedRoom } from "./rooms/wanted.ts";
import { searchRequests } from "./search/requests.ts";
import SearchDialog from "./search/SearchDialog.vue";
import { isApple, opensSearch, shortcutName, shortcutText } from "./search/shortcut.ts";
import { savedText } from "./search/text.ts";
import TaskForm from "./tasks/TaskForm.vue";
import TeamSection from "./team/TeamSection.vue";
import { layoutFor, opened, type Layout, type OpenTerminal } from "./terminals/open.ts";
import WorkspaceList from "./workspaces/WorkspaceList.vue";

const TerminalGrid = defineAsyncComponent(() => import("./terminals/TerminalGrid.vue"));
const BoardSection = defineAsyncComponent(() => import("./board/BoardSection.vue"));
const NotesSection = defineAsyncComponent(() => import("./notes/NotesSection.vue"));
const RoomsSection = defineAsyncComponent(() => import("./rooms/RoomsSection.vue"));
const ConversationSection = defineAsyncComponent(() => import("./conversation/ConversationSection.vue"));

const { token } = defineProps<{ readonly token: string | null }>();

const state = shallowRef<ApplicationState | null>(null);
const connection = ref<Connection>(token === null ? "refused" : "connecting");
const received = shallowRef<ReceivedTimes>(new Map());
const now = ref(Date.now());
const seen = shallowRef<SeenTurns>(new Map());
const terminals = shallowRef<readonly OpenTerminal[]>([]);
const layout = ref<Layout>(1);
const isTaskOpen = ref(false);
const board = ref<"closed" | "shown" | "hidden">("closed");
const wantedCard = shallowRef<{ readonly project: number; readonly number: number; readonly comment?: number | null } | null>(null);
const notes = ref<"closed" | "shown" | "hidden">("closed");
const tab = ref<Tab>(storedTab(localStorage));
const hasOpenedRooms = ref(tab.value === "rooms");
const wantedRoom = shallowRef<WantedRoom | null>(null);
const isSearching = ref(false);
const searchedProject = ref<number | null>(null);
const onApple = isApple(navigator);
const projects = computed(() => (state.value?.team?.kind === "ready" ? state.value.team.projects : []));
let openedResults = 0;
const seenRooms = ref(0);
const hasNewInRooms = computed(() => seenRooms.value >= 0 && (state.value?.rooms ?? []).some((room) => isNew(room, localStorage)));
const ask = (path: string, body?: unknown) => askServer(path, token ?? "", body);

const rows = computed(() => rowsOf(state.value?.agents ?? [], received.value, now.value, seen.value));
const remote = computed(() => rows.value.filter(({ isRemote }) => isRemote));
const local = computed(() => rows.value.filter(({ isRemote }) => !isRemote));
const localAttention = computed(() => attentionText(local.value));
const attention = computed(() => attentionText(rows.value));
const waitingInChats = computed(() => waitingText(state.value?.inbox ?? null, "chats"));
const waitingInRooms = computed(() => waitingText(state.value?.inbox ?? null, "rooms"));
const notices = computed(() => noticesOf(connection.value, state.value));

const draftOwners = computed(() => {
  const team = state.value?.team;
  if (!state.value || team?.kind === "unavailable") return "";
  if (!team) return "null";
  return JSON.stringify({ team: team.id, bots: team.bots.map(({ id }) => id), rooms: state.value?.rooms?.map(({ id }) => id) ?? null } satisfies LiveOwners);
});
watch(draftOwners, (owners) => owners && dropOldDrafts(JSON.parse(owners), () => localStorage, Date.now()));

function show(next: ApplicationState): void {
  now.value = Date.now();
  received.value = receivedTimes(received.value, next.agents, now.value);
  state.value = next;
  see();
}

function choose(next: Tab): void {
  tab.value = next;
  hasOpenedRooms.value ||= next === "rooms";
  saveTab(next, localStorage);
}

function toggled(view: "closed" | "shown" | "hidden"): "shown" | "hidden" {
  const isHiding = view === "shown" && tab.value === "chats";
  choose("chats");
  return isHiding ? "hidden" : "shown";
}

function openTask(): void {
  choose("chats");
  isTaskOpen.value = true;
}

watch(chosenBot, (bot) => {
  if (bot !== null) choose("chats");
});

function see(): void {
  const agents = state.value?.agents ?? [];
  const visible = new Set(document.visibilityState === "visible" ? terminals.value.map(({ key }) => key) : []);
  saveSeenTurns(agents, visible, localStorage);
  seen.value = storedTurns(agents, localStorage);
}

function open({ key, address, createdAtMilliseconds, title }: AgentRow): void {
  layout.value = layoutFor(layout.value, terminals.value.length + 1);
  terminals.value = opened(terminals.value, { key, address, createdAtMilliseconds, title }, layout.value);
  see();
}

const rowAt = (address: string) => rows.value.find((row) => row.address === address);

function canOpen(place: Place): boolean {
  if (place.kind === "terminal") return rowAt(place.address) !== undefined;
  return place.kind !== "room" || (state.value?.rooms ?? []).some(({ id }) => id === place.room);
}

function openPlace(place: Place): void {
  if (place.kind === "terminal") {
    const row = rowAt(place.address);
    return row && open(row);
  }
  choose(place.kind === "room" ? "rooms" : "chats");
  if (place.kind === "room") {
    wantedRoom.value = { room: place.room, message: place.message };
    return;
  }
  if (place.kind === "conversation") return showConversationOf(place.bot, place.target);
  openCard(place);
}

function openCard({ project, number }: { readonly project: number; readonly number: number }): void {
  choose("chats");
  board.value = "shown";
  wantedCard.value = { project, number };
}

function close(key: string): void {
  terminals.value = terminals.value.filter((terminal) => terminal.key !== key);
}

function arrange(next: Layout): void {
  layout.value = next;
  terminals.value = terminals.value.slice(-next);
}

async function openMessage(project: number, bot: number, { id, piece }: SearchResult): Promise<void> {
  openedResults += 1;
  const current = openedResults;
  const sent = await searchRequests(ask).message(project, bot, id);
  if (current === openedResults) showConversationOf(bot, sent.kind === "done" ? sent.answer.target : null, savedText(sent, piece));
}

function openResult(project: number, result: SearchResult): void {
  const { id, kind, place } = result;
  choose(place.kind === "room" ? "rooms" : "chats");
  openedResults += 1;
  if (place.kind === "room") wantedRoom.value = { room: place.room, message: kind === "message" ? id : null };
  else if (place.kind === "card") {
    board.value = "shown";
    wantedCard.value = { project, number: place.number, comment: kind === "comment" ? id : null };
  } else if (kind === "bot") showConversationOf(place.bot);
  else void openMessage(project, place.bot, result);
}

function press(event: KeyboardEvent): void {
  const isInTerminal = event.target instanceof Element && event.target.closest(".screen") !== null;
  if (!opensSearch(event, { isApple: onApple, isInTerminal }) || !projects.value.length || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  event.stopPropagation();
  isSearching.value = true;
}

document.addEventListener("keydown", press, { capture: true });
document.addEventListener("visibilitychange", see);

if (token !== null) followServer({ ...serverAt(location, token), onState: show, onConnection: (next) => (connection.value = next) });
const clock = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => {
  clearInterval(clock);
  document.removeEventListener("keydown", press, { capture: true });
  document.removeEventListener("visibilitychange", see);
});
</script>

<template>
  <header>
    <h1>agents-guild</h1>
    <div class="headerActions">
      <button v-if="projects.length" type="button" :title="shortcutText(onApple)" @click="isSearching = true">Search <kbd>{{ shortcutName(onApple) }}</kbd></button>
      <button v-if="state?.team" type="button" :aria-pressed="board === 'shown' && tab === 'chats'" @click="board = toggled(board)">Board</button>
      <button v-if="state?.team" type="button" :aria-pressed="notes === 'shown' && tab === 'chats'" @click="notes = toggled(notes)">Notes</button>
      <button v-if="state && (!isTaskOpen || (state.team && tab === 'rooms'))" type="button" @click="openTask">New task</button>
    </div>
  </header>
  <div role="status" class="notices">
    <p v-for="notice in notices" :key="notice" class="notice">{{ notice }}</p>
  </div>
  <SearchDialog v-if="isSearching" v-model:project="searchedProject" :projects="projects" :ask="ask" :shortcut="shortcutText(onApple)" @open="openResult" @close="isSearching = false" />
  <TerminalGrid v-if="token !== null && terminals.length" :terminals="terminals" :layout="layout" :token="token" :ask="ask" :agents="state?.agents ?? []" @close="close" @layout="arrange" />
  <nav v-if="state?.team" class="tabs" aria-label="Views">
    <button type="button" :aria-pressed="tab === 'chats'" @click="choose('chats')">Chats<span v-if="waitingInChats" class="waiting needsYou"> {{ waitingInChats }}</span><span v-if="attention" class="attention"> {{ attention }}</span></button>
    <button type="button" :aria-pressed="tab === 'rooms'" @click="choose('rooms')">Rooms<span v-if="waitingInRooms" class="waiting needsYou"> {{ waitingInRooms }}</span><span v-if="hasNewInRooms" class="attention"> new</span></button>
  </nav>
  <main v-if="state">
    <InboxSection v-if="state.team" :inbox="state.inbox" :team="state.team" :rooms="state.rooms ?? []" :now="now" :ask="ask" :can-open="canOpen" @open="openPlace" />
    <RoomsSection v-if="hasOpenedRooms && state.team" v-show="tab === 'rooms'" :team="state.team" :rooms="state.rooms" :mark="state.board" :is-shown="tab === 'rooms'" :wanted="wantedRoom" :ask="ask" @seen="seenRooms += 1" @open-card="openCard" />
    <div v-show="tab === 'chats' || !state.team" class="chats">
      <TaskForm v-if="isTaskOpen" :ask="ask" :workspaces="state.workspaces" :now="now" @close="isTaskOpen = false" />
      <section v-if="state.coder.kind !== 'off'">
        <h2>Workspaces</h2>
        <WorkspaceList v-if="state.workspaces.length" :workspaces="state.workspaces" :agents="state.agents" :are-agents-live="connection === 'connected' && state.terminals === 'connected'" :ask="ask" />
        <p v-else-if="state.coder.kind === 'checking'" class="empty">Asking Coder…</p>
        <p v-else-if="state.coder.kind === 'ready'" class="empty">No workspaces.</p>
        <p v-else class="empty">Unknown while Coder doesn't answer.</p>
      </section>
      <BoardSection v-if="board !== 'closed' && state.team" v-show="board === 'shown'" :team="state.team" :mark="state.board" :is-shown="board === 'shown'" :wanted="wantedCard" :ask="ask" />
      <NotesSection v-if="notes !== 'closed' && state.team" v-show="notes === 'shown'" :team="state.team" :mark="state.notes" :is-shown="notes === 'shown'" :now="now" :ask="ask" />
      <ConversationSection v-if="state.team && chosenBot !== null" :team="state.team" :mark="state.board" :ask="ask" @open-card="openCard" />
      <TeamSection v-if="state.team" :team="state.team" :rooms="state.rooms ?? []" :rows="rows" :are-agents-live="connection === 'connected' && state.terminals === 'connected'" :now="now" :ask="ask" @open="open" />
      <section>
        <h2>Agents in workspaces</h2>
        <AgentList v-if="remote.length" :rows="remote" :ask="ask" @open="open" />
        <p v-else-if="state.terminals === 'connected'" class="empty">No agents.</p>
      </section>
      <details v-if="local.length">
        <summary>
          <h2>Agents on this computer</h2>
          <span class="count">{{ local.length }}</span>
          <span v-if="localAttention" class="attention">{{ localAttention }}</span>
        </summary>
        <AgentList :rows="local" :ask="ask" @open="open" />
      </details>
    </div>
  </main>
  <p v-else-if="connection === 'connecting'" class="empty">Connecting…</p>
</template>
