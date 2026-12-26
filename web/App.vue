<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch, watchEffect } from "vue";
import type { ShownQuote } from "../contract/quotes.ts";
import type { RoomView } from "../contract/rooms.ts";
import type { SearchResult } from "../contract/search.ts";
import type { ApplicationState } from "../contract/state.ts";
import type { BotView, TeamView } from "../contract/team.ts";
import { hashOf, type Spot, spotOf } from "./address/spot.ts";
import { createSteps } from "./address/steps.ts";
import { closeOpenCard, focusWork, isOpenCard, uncoverPage } from "./board/open-dialog.ts";
import type { WantedCard } from "./board/wanted-card.ts";
import { attentionText, receivedTimes, rowsOf, type AgentRow, type ReceivedTimes } from "./agents/rows.ts";
import { saveSeenTurns, storedTurns, type SeenTurns } from "./agents/seen.ts";
import { provideLooks } from "./bots/looks.ts";
import { askServer, followServer, serverAt, type Connection } from "./connection.ts";
import { awayFromEnd, leaveThread, opened, type Showing, showConversationOf, showRoom, showThread } from "./conversation/chosen.ts";
import { existsIn, firstOf, openedAgain, savedOpened, saveOpened } from "./conversation/open.ts";
import type { SavedText } from "./conversation/open.ts";
import type { Target } from "./conversation/target.ts";
import { keptTexts } from "./kept-page.ts";
import { dropOldDrafts, hasDraft, type LiveOwners } from "./drafts.ts";
import { useOutside } from "./files/useOutside.ts";
import FileNote from "./files/FileNote.vue";
import { provideFiles } from "./files/provided.ts";
import { provideImages } from "./images/provided.ts";
import { ignoreRepeat } from "./held-key.ts";
import Icon from "./Icon.vue";
import { crashNeed, crashesOf, withoutCuts } from "./inbox/crashes.ts";
import { endedIn } from "./away/model.ts";
import { useAway } from "./away/page.ts";
import InboxButton from "./inbox/InboxButton.vue";
import InboxSection from "./inbox/InboxSection.vue";
import { keyOf, pageTitle, type Place, shownLines } from "./inbox/lines.ts";
import { destinationOf, isIn, isNextKey, type LastOpened, type Need, nextOf, steadyNeeds } from "./inbox/needs.ts";
import NeedsLine from "./inbox/NeedsLine.vue";
import SpokenItems from "./inbox/SpokenItems.vue";
import { asksUser, waitsIn } from "./inbox/waits.ts";
import { unsavedOfTeam } from "./unsaved-page.ts";
import { provideQuestions } from "./questions/models.ts";
import { beginsToWrite, lastChoice } from "./last-choice.ts";
import { createOpening, type Way } from "./motion/opening.ts";
import { isByHand, mover, wayOf } from "./motion/page.ts";
import { createSlide, type Slid } from "./motion/slide.ts";
import { type BotRow, botRow, type Line } from "./list/bot-row.ts";
import BotList from "./list/BotList.vue";
import BotPicture from "./list/BotPicture.vue";
import { limitCalls, limitOfBot } from "./limits/text.ts";
import { keepSame } from "./same.ts";
import ListNotices from "./list/ListNotices.vue";
import MenuButton from "./list/MenuButton.vue";
import ListEdge from "./list/ListEdge.vue";
import { closesByItself, isNarrow, isStoredClosed, saveClosed, type Side } from "./list/order.ts";
import { type ListSize, longestIn, saveWidth, storedWidth } from "./list/width.ts";
import { formChoices, type FormKind, formTitle, inBar, type Middle, type PageKind, pageNames } from "./list/places.ts";
import RoomPicture from "./list/RoomPicture.vue";
import { knowsAgents, noticesOf } from "./notices.ts";
import { waitsInTitle } from "./page-title.ts";
import PasteAddress from "./PasteAddress.vue";
import { isToldOutside, pasteText, pasteTitle, refusedNotice, refusedTitle, withPasteFirst } from "./refused.ts";
import { keepToken } from "./token.ts";
import { createProjectChoice } from "./projects/choice.ts";
import { marksOf } from "./projects/marks.ts";
import { roomRequests } from "./rooms/requests.ts";
import RoomForm from "./rooms/RoomForm.vue";
import RoomProfile from "./rooms/RoomProfile.vue";
import { categoriesIn, partsOf } from "./categories/groups.ts";
import { newText, withNew } from "./list/room-row.ts";
import { notPinnedOf } from "./list/pins.ts";
import RoomsSection from "./rooms/RoomsSection.vue";
import { isNew, seeShown } from "./rooms/seen.ts";
import { searchRequests } from "./search/requests.ts";
import SearchDialog from "./search/SearchDialog.vue";
import { isApple, opensSearch, shortcutName, shortcutText } from "./search/shortcut.ts";
import { savedText } from "./search/text.ts";
import TaskForm from "./tasks/TaskForm.vue";
import { focusChoice, provideOldModels } from "./old/models.ts";
import { provideTeamActions } from "./team/actions.ts";
import SetupPage from "./setup/SetupPage.vue";
import { isArchived } from "./team/archive.ts";
import { notArchivedOf } from "./team/archived.ts";
import ArchivedBots from "./team/ArchivedBots.vue";
import ArchivedProfile from "./team/ArchivedProfile.vue";
import ArchiveQuestion from "./team/ArchiveQuestion.vue";
import { provideArchiving } from "./team/archiving.ts";
import BotForm from "./team/BotForm.vue";
import { provideFolderChanges } from "./team/folder/asked.ts";
import FolderDialog from "./team/folder/FolderDialog.vue";
import BotProfile from "./team/BotProfile.vue";
import ProjectForm from "./team/ProjectForm.vue";
import { afterCommand, type CreatedBot, withCreated, withoutText } from "./team/command.ts";
import { changeBot } from "./team/requests.ts";
import PauseLine from "./team/PauseLine.vue";
import { workText } from "./team/queue-text.ts";
import TeamQuestion from "./team/TeamQuestion.vue";
import { opened as withOpened, panelOf, replaced, type Layout, type OpenTerminal } from "./terminals/open.ts";

const TerminalGrid = defineAsyncComponent(() => import("./terminals/TerminalGrid.vue"));
const CardWindow = defineAsyncComponent(() => import("./board/CardWindow.vue"));
const BoardSection = defineAsyncComponent(() => import("./board/BoardSection.vue"));
const NotesSection = defineAsyncComponent(() => import("./notes/NotesSection.vue"));
const TeamChart = defineAsyncComponent(() => import("./chart/TeamChart.vue"));
const UsageSection = defineAsyncComponent(() => import("./usage/UsageSection.vue"));
const OthersSection = defineAsyncComponent(() => import("./others/OthersSection.vue"));
const CategoriesDialog = defineAsyncComponent(() => import("./categories/CategoriesDialog.vue"));
const RoomPanel = defineAsyncComponent(() => import("./rooms/RoomPanel.vue"));
const FilePane = defineAsyncComponent(() => import("./files/FilePane.vue"));
const LargeImage = defineAsyncComponent(() => import("./images/LargeImage.vue"));
const PictureDialog = defineAsyncComponent(() => import("./files/PictureDialog.vue"));
const ConversationSection = defineAsyncComponent(() => import("./conversation/ConversationSection.vue"));

const mostKeptConversations = 10;

const { token } = defineProps<{ readonly token: string | null }>();

const state = shallowRef<ApplicationState | null>(null);
const connection = ref<Connection>(token === null ? "refused" : "connecting");
const received = shallowRef<ReceivedTimes>(new Map());
const now = ref(Date.now());
const seen = shallowRef<SeenTurns>(new Map());
const terminals = shallowRef<readonly OpenTerminal[]>([]);
const layout = ref<Layout>(1);
const side = ref<Side>(null);
const middle = shallowRef<Middle>({ kind: "conversation" });
const usedPages = shallowRef<ReadonlySet<PageKind>>(new Set());
const forms = shallowRef<readonly { readonly form: FormKind; readonly project: number | null }[]>([]);
const createdBots = shallowRef<readonly CreatedBot[]>([]);
const createdTexts = computed(() => [...new Set(createdBots.value.flatMap(({ text }) => text ?? []))]);
const wantedCard = shallowRef<WantedCard | null>(null);
const wantedRestore = shallowRef<{ readonly id: number } | null>(null);
const isSearching = ref(false);
const shownCategories = shallowRef<{ readonly project: number; readonly isFromBot: boolean } | null>(null);
const openedCategories = computed(() => {
  const view = shownCategories.value && categoriesOf(shownCategories.value.project);
  return view && { view, isFromBot: shownCategories.value?.isFromBot === true };
});
const searchedProject = ref<number | null>(null);
const onApple = isApple(navigator);
const seenRooms = ref(0);
const choice = createProjectChoice(() => localStorage);
const project = ref<number | null>(null);
const width = ref(window.innerWidth);
const isListClosed = ref(isStoredClosed(localStorage));
const chosenWidth = ref(storedWidth(localStorage));
const isListOver = ref(false);
const isVisible = ref(document.visibilityState === "visible");

const ask = (path: string, body?: unknown) => askServer(path, token ?? "", body).then(withPasteFirst);
const requestsOfRooms = roomRequests(ask);

const known = computed<TeamView | null>((previous) => (state.value?.team?.kind === "ready" ? state.value.team : (previous ?? null)));
watch(() => known.value?.id, (id) => id !== undefined && unsavedOfTeam(id), { immediate: true });
const projects = computed(() => known.value?.projects ?? []);
const categories = computed(() => known.value?.categories ?? []);
const categoriesOf = (id: number) => categories.value.find((one) => one.project === id) ?? null;
const bots = computed(() => known.value?.bots ?? []);
const notArchived = computed(() => notArchivedOf(bots.value));
watch(bots, (all) => (createdBots.value = afterCommand(createdBots.value, all)));
const rooms = computed<readonly RoomView[]>((previous) => state.value?.rooms ?? previous ?? []);
const newRooms = computed(() => (seenRooms.value >= 0 ? rooms.value.filter((room) => isNew(room, localStorage)) : []));
const newRoomIds = computed(() => new Set(newRooms.value.map(({ id }) => id)));
const noon = computed(() => new Date(now.value).setHours(12, 0, 0, 0));

const rows = computed(() => rowsOf(state.value?.agents ?? [], received.value, now.value, seen.value));
const rowAt = (address: string | null) => rows.value.find((row) => row.address === address) ?? null;
const otherRows = computed(() => {
  const own = new Set(bots.value.map(({ address }) => address));
  return rows.value.filter(({ address }) => !own.has(address));
});
const areAgentsLive = computed(() => knowsAgents(connection.value, state.value));
const isConnected = computed(() => connection.value === "connected");
const hasTextLeft = ref(false);
watchEffect(() => (document.title = connection.value === "refused" ? refusedTitle : pageTitle(waitsInTitle.value)));
const refusal = computed(() => (connection.value === "refused" ? { hadState: state.value !== null, hadToken: token !== null, hasText: hasTextLeft.value } : null));
const statusOfToken = (pasted: string) => serverAt(location, pasted).sessionStatus();
const { origin } = location;

// The page loads again in the place where it is, and its address never has the token.
function openWithToken(pasted: string): void {
  keepToken(sessionStorage, pasted);
  location.reload();
}

const notices = computed(() => [
  ...noticesOf(connection.value, state.value),
  ...(state.value?.team?.kind === "unavailable" ? [`The app can't read the team now. ${known.value ? "The page shows the last known state." : "The rest of the page still works."}`] : []),
]);

const { away, refresh: readAway } = useAway(ask, () => known.value?.id ?? null);
const questions = provideQuestions(ask, () => known.value?.id ?? null, () => bots.value);
// A bot that a crash cut is in the line of the crash, and nowhere else.
const seenInbox = computed(() => state.value?.inbox && withoutCuts(state.value.inbox));
const inboxLines = computed<readonly Line[]>(() => {
  const inbox = seenInbox.value;
  if (!inbox || !known.value) return [];
  const shown = new Map(shownLines(inbox, { team: known.value, rooms: rooms.value, now: noon.value, askedBy: questions.textOf }).map((line) => [line.key, line]));
  return inbox.lines.flatMap((line) => {
    const own = shown.get(keyOf(line));
    return own ? [{ line, shown: own }] : [];
  });
});
const linesOfBots = computed(() => Map.groupBy(inboxLines.value, ({ line }) => line.bot));
const callsAtLimit = computed((before?: ReadonlyMap<number, string>) => keepSame(before, known.value ? limitCalls(known.value, noon.value) : new Map()));
const rowOfBots = computed<ReadonlyMap<number, BotRow>>(() => new Map(bots.value.map((bot) => [bot.id, botRow(bot, { agent: rowAt(bot.address), lines: linesOfBots.value.get(bot.id) ?? [], areAgentsLive: areAgentsLive.value, isPaused: Boolean(known.value?.queue.pause), now: now.value, limit: known.value && limitOfBot(known.value.queue, bot.id), asked: questions.textOf(bot.id) })])));
const waits = computed(() => waitsIn(seenInbox.value ?? null));
const waitsOfBots = computed(() => new Map([...Map.groupBy((seenInbox.value?.lines ?? []).filter(asksUser), ({ bot }) => bot)].map(([bot, lines]) => [bot, lines.length])));
// The pinned bots stand outside of their projects.
const marksOfProject = (id: number) => marksOf(id, seenInbox.value ?? null, notPinnedOf(notArchived.value));

const teamActions = provideTeamActions({ ask, team: () => known.value, rows: () => rows.value, areAgentsLive: () => areAgentsLive.value });
const folderChanges = provideFolderChanges();
const archiving = provideArchiving(ask, () => bots.value);
const archivedQuestion = computed(() => {
  const question = archiving.question.value;
  const bot = question && bots.value.find(({ id }) => id === question.bot);
  return question && bot ? { question, bot } : null;
});
const folderBot = computed(() => bots.value.find(({ id }) => id === folderChanges.asked.value?.bot) ?? null);

const oldModels = provideOldModels({ ask, team: () => known.value, rows: () => rows.value, areAgentsLive: () => areAgentsLive.value });

provideLooks({ ask, team: () => known.value });
const files = provideFiles(ask, (bot) => bots.value.find(({ id }) => id === bot)?.folder ?? null);
const sentImages = provideImages(ask);
const largeImage = computed(() => sentImages.large.value);
const openedFile = computed(() => files.text.value);
const openedPicture = computed(() => files.picture.value);
const fileNote = computed(() => files.note.value);
// A box behind an open window can't be seen, and the terminals are beside the page.
const noteDialog = computed(() => fileNote.value?.asked.anchor.closest("dialog, .terminals") ?? null);
useOutside(files, (bot) => bots.value.find(({ id }) => id === bot)?.name ?? "this bot");

const openedBot = computed(() => (opened.value?.kind === "bot" ? (bots.value.find(({ id }) => id === opened.value?.id) ?? null) : null));
const openedRoom = computed(() => (opened.value?.kind === "room" ? (rooms.value.find(({ id }) => id === opened.value?.id) ?? null) : null));
const openedThread = computed(() => (openedRoom.value && opened.value?.kind === "room" ? (opened.value.thread ?? null) : null));
const readyTeam = computed(() => (state.value?.team?.kind === "ready" ? state.value.team : null));
const needs = computed<readonly Need[]>(() => (readyTeam.value ? [...crashesOf(seenInbox.value ?? null).map(crashNeed), ...inboxLines.value.filter(({ line }) => asksUser(line)).map(({ line, shown }) => ({ key: shown.key, bot: line.bot, sinceMilliseconds: line.sinceMilliseconds, shown, isOff: line.kind === "off" && line.reason === "stopped by a bot" }))] : []));
const openedName = computed(() => openedBot.value?.name ?? openedRoom.value?.name ?? null);
const ownTerminal = computed(() => rowAt(openedBot.value?.address ?? null));
// The file covers the terminal or the profile that was open, which comes back when it closes.
const shownSide = computed<Side>(() => {
  if (openedFile.value && middle.value.kind === "conversation" && openedName.value !== null) return "file";
  if (side.value === "terminal") return terminals.value.length ? "terminal" : null;
  return side.value === "profile" && middle.value.kind === "conversation" && openedName.value !== null ? "profile" : null;
});
const isOwnTerminalOpen = computed(() => shownSide.value === "terminal" && terminals.value.some(({ key }) => key === ownTerminal.value?.key));
const isGridKept = computed(() => shownSide.value === "terminal" || (shownSide.value === "file" && side.value === "terminal" && terminals.value.length > 0));
// The terminals are in the place of the middle, or over it in a narrow page. Its button of the Inbox is then at their corner.
const isMiddleCovered = computed(() => shownSide.value === "terminal" && (layout.value > 1 || isNarrow(width.value)));
const isWithoutMiddle = computed(() => shownSide.value === "terminal" && layout.value > 1);
const shownConversation = computed(() => (middle.value.kind === "conversation" && !isWithoutMiddle.value ? opened.value : null));
const isOverNames = ref(false);
const isNamePressed = ref(false);
const heldNeeds = shallowRef<ReadonlySet<string> | null>(null);
watch(() => isOverNames.value || isNamePressed.value, (isHeld) => (heldNeeds.value = isHeld ? new Set(needs.value.map(({ key }) => key)) : null));
const steady = computed(() => steadyNeeds(needs.value, heldNeeds.value));
const isNeedHere = (need: Need): boolean => !awayFromEnd.has(need.bot) && isIn(need, shownConversation.value);
const elsewhere = computed(() => steady.value.filter((need) => !isNeedHere(need)));
const isSmall = computed(() => (isNarrow(width.value) ? !isListOver.value : isListClosed.value || closesByItself(width.value, shownSide.value)));
const longestList = computed(() => longestIn(width.value, isWithoutMiddle.value ? null : shownSide.value));
const listSize = computed<ListSize>(() => ({ isSmall: isSmall.value, width: Math.min(chosenWidth.value, longestList.value) }));
const hasEdge = computed(() => !closesByItself(width.value, shownSide.value));
const shownPage = computed(() => (middle.value.kind === "conversation" || middle.value.kind === "form" ? null : middle.value.kind));
const isShown = (page: PageKind) => middle.value.kind === page;
watch(() => isShown("inbox"), (isHere) => isHere && readAway());
const projectNamed = (id: number | null) => projects.value.find((one) => one.id === id);
const suggestedOf = (id: number) => {
  const own = projectNamed(id);
  return own ? [{ ...own, rooms: rooms.value.filter((room) => room.project === id) }] : [];
};
const suggested = computed(() => new Map(projects.value.flatMap(({ id }) => suggestedOf(id).map((one) => [id, one]))));
const newForms = computed(() => formChoices(Boolean(state.value?.team), project.value !== null));
const prefixes = computed(() => projects.value.map(({ cardPrefix }) => cardPrefix));

const draftOwners = computed(() => {
  const team = state.value?.team;
  if (!state.value || team?.kind === "unavailable") return "";
  if (!team) return "null";
  return JSON.stringify({ team: team.id, bots: team.bots.map(({ id }) => id), rooms: state.value?.rooms?.map(({ id }) => id) ?? null } satisfies LiveOwners);
});
watch(draftOwners, (owners) => {
  if (!owners) return;
  const live: LiveOwners | null = JSON.parse(owners);
  dropOldDrafts(live, () => localStorage, Date.now());
  keptTexts.dropOld(live);
});

function show(next: ApplicationState): void {
  now.value = Date.now();
  received.value = receivedTimes(received.value, next.agents, now.value);
  state.value = next;
  see();
  void begin();
}

function settleProject(): void {
  if (known.value) project.value = choice.settle(known.value);
}

// Everything that changes the project comes here.
function enter(next: number | null): void {
  if (next === null) return;
  choice.want(next);
  settleProject();
}

// A room that was just created is open before the state of the page has it. One that existed and left gives its place to another.
let lastExisting: string | null = null;
let settled: typeof opened.value = null;
const inList = (): readonly BotView[] => projects.value.flatMap(({ id }) => partsOf(notArchived.value.filter((bot) => bot.project === id), categoriesIn(categories.value, id)).flatMap((part) => part.bots));
function settleOpened(): void {
  if (!known.value) return;
  // The conversation of an archived bot can be open, but it never opens by itself.
  const all = { projects: projects.value, bots: bots.value, rooms: rooms.value };
  const key = opened.value && `${opened.value.kind} ${opened.value.id}`;
  if (existsIn(all, opened.value)) {
    lastExisting = key;
    return;
  }
  if (key !== null && key !== lastExisting) return;
  const saved = savedOpened(known.value.id, localStorage);
  const next = existsIn(all, saved) ? saved : firstOf({ ...all, bots: inList() });
  if (!next) opened.value = null;
  else opened.value = openedAgain(opened.value, next.kind === "bot" ? { kind: "bot", id: next.id, target: null, saved: null, isToWrite: false } : { kind: "room", id: next.id, message: null, isToWrite: false });
  settled = opened.value;
}
watch([known, rooms], () => {
  const before = shownHash();
  settleProject();
  settleOpened();
  if (shownHash() !== before) steps.followServer();
});
watch(() => [opened.value?.opening, openedBot.value?.project ?? openedRoom.value?.project] as const, ([, own]) => {
  if (own === undefined || !opened.value || !known.value) return;
  enter(own);
  saveOpened(known.value.id, opened.value, localStorage);
});
watch(() => opened.value && `${opened.value.kind} ${opened.value.id}`, files.leave);
// Only the user leaves a page or a form for a conversation.
watch(opened, (next) => {
  if (next !== settled) middle.value = { kind: "conversation" };
  settleOpened();
});

function goTo(next: Middle): void {
  lastChoice.choose();
  middle.value = next;
  isListOver.value = false;
}

function openPage(page: PageKind): void {
  if (isShown(page)) return goTo({ kind: "conversation" });
  showPage(page);
}

// The terminals give their place to the Inbox, and come back with the button of the terminal. Their button leaves with them, so the focus goes to the same one of the page.
const inboxButton = useTemplateRef("inboxButton");
async function openInboxFromTerminals(): Promise<void> {
  side.value = null;
  showPage("inbox");
  await nextTick();
  inboxButton.value?.$el.focus();
}

// A form has no address: it is over the place that opened it.
const isCardOpen = ref(false);
const spot = computed<Spot>((previous) => {
  const { kind } = middle.value;
  if (kind === "form") return previous ?? { kind: "start" };
  if (kind === "inbox" || kind === "others") return { kind };
  if (kind !== "conversation") return project.value === null ? { kind: "start" } : { kind, project: project.value };
  if (!opened.value) return { kind: "start" };
  return opened.value.kind === "bot" ? { kind: "bot", bot: opened.value.id } : { kind: "room", room: opened.value.id, thread: opened.value.thread ?? null };
});
const shownHash = (): string => hashOf(spot.value);
const isCovered = computed(() => isCardOpen.value || middle.value.kind === "form");

function showPage(page: PageKind): void {
  usedPages.value = new Set([...usedPages.value, page]);
  goTo({ kind: page });
}

function openSpot(next: Spot): void {
  const isSame = middle.value.kind !== "form" && hashOf(next) === shownHash();
  if (isSame) return;
  if (next.kind === "inbox" || next.kind === "others") return showPage(next.kind);
  if ("project" in next && projectNamed(next.project)) {
    enter(next.project);
    return showPage(next.kind);
  }
  if (next.kind === "bot" && bots.value.some(({ id }) => id === next.bot)) showConversationOf(next.bot);
  if (next.kind === "room" && rooms.value.some(({ id }) => id === next.room)) {
    const left = opened.value?.kind === "room" && opened.value.id === next.room ? (opened.value.thread ?? null) : null;
    if (next.thread !== null) showThread(next.room, next.thread, null);
    else if (left !== null) leaveThread(next.room, left);
    else showRoom(next.room);
  }
  goTo({ kind: "conversation" });
}

const steps = createSteps({
  history,
  place: location,
  storage: sessionStorage,
  open: (hash) => openSpot(spotOf(hash)),
  shown: () => ({ hash: shownHash(), isCovered: isCovered.value }),
  uncover: () => {
    const hadCard = isCardOpen.value;
    return uncoverPage() && !(hadCard && middle.value.kind === "form");
  },
});
watch([shownHash, isCovered], steps.follow, { flush: "post" });

let hasBegun = false;
async function begin(): Promise<void> {
  if (hasBegun || !state.value || state.value.team?.kind === "unavailable") return;
  hasBegun = true;
  const first = spotOf(location.hash);
  if (first.kind !== "start") openSpot(first);
  await nextTick();
  steps.begin();
}

function leaveGoneThread(room: number, first: number): void {
  steps.followServer();
  showRoom(room, first);
}

const workingBots = computed(() => [...rowOfBots.value.values()].filter(({ face }) => face === "works" || face === "thinks").length);

const bar = useTemplateRef("bar");
const nameInBar = (page: (typeof inBar)[number]): string => [pageNames[page], page === "rooms" ? newText(newRooms.value.length) : ""].filter(Boolean).join(", ");

function openForm(form: FormKind, ofForm: number | null = form === "bot" || form === "room" ? project.value : null): void {
  if (!forms.value.some((one) => one.form === form && one.project === ofForm)) forms.value = [...forms.value, { form, project: ofForm }];
  goTo({ kind: "form", form, project: ofForm });
}

function openNew(chosen: FormKind | "category"): void {
  if (chosen !== "category") return openForm(chosen);
  if (project.value !== null) shownCategories.value = { project: project.value, isFromBot: false };
}

const isFormShown = (one: { readonly form: FormKind; readonly project: number | null }) => middle.value.kind === "form" && middle.value.form === one.form && middle.value.project === one.project;

function closeForm(closed: { readonly form: FormKind; readonly project: number | null }): void {
  if (isFormShown(closed)) goTo({ kind: "conversation" });
  forms.value = forms.value.filter((one) => one !== closed);
}

async function closeBotForm(form: { readonly form: FormKind; readonly project: number | null }, notice: string | null, created?: { readonly bot: number; readonly isLastChoice: boolean }): Promise<void> {
  closeForm(form);
  if (created) createdBots.value = afterCommand(withCreated(createdBots.value, created.bot, notice), bots.value);
  if (!created?.isLastChoice) return;
  // A bot whose folder has conversations waits for the choice of the user.
  const isLast = lastChoice.hold();
  const model = oldModels.of(created.bot);
  await model.read();
  if (model.hasChoice() && isLast()) showConversationOf(created.bot);
}

async function chooseConversation(): Promise<void> {
  const bot = openedBot.value;
  if (!bot) return;
  if (isNarrow(width.value)) side.value = null;
  if (bot.state.kind !== "off") oldModels.of(bot.id).open();
  await nextTick();
  focusChoice();
}

function projectCreated(form: { readonly form: FormKind; readonly project: number | null }, created: number, isLastChoice: boolean): void {
  closeForm(form);
  if (!isLastChoice) return;
  enter(created);
  openForm("bot", created);
}

function roomCreated(form: { readonly form: FormKind; readonly project: number | null }, created: number, isLastChoice: boolean): void {
  closeForm(form);
  if (isLastChoice) showRoom(created, null, true);
}

function openFromList(bot: number): void {
  isListOver.value = false;
  showConversationOf(bot);
}

function openSearch(): void {
  searchedProject.value = project.value;
  isSearching.value = true;
}

function see(): void {
  const agents = state.value?.agents ?? [];
  const visible = new Set(document.visibilityState === "visible" && shownSide.value === "terminal" ? terminals.value.map(({ key }) => key) : []);
  saveSeenTurns(agents, visible, localStorage);
  seen.value = storedTurns(agents, localStorage);
}

const grid = useTemplateRef<{ focus: (key: string) => void }>("grid");

async function openTerminal(row: AgentRow): Promise<void> {
  lastChoice.choose();
  files.closeText();
  terminals.value = withOpened(terminals.value, panelOf(row, bots.value), layout.value);
  side.value = "terminal";
  see();
  await nextTick();
  grid.value?.focus(row.key);
}

function replace(key: string, next: OpenTerminal): void {
  lastChoice.choose();
  terminals.value = replaced(terminals.value, key, next);
  see();
}

function arrange(next: Layout): void {
  layout.value = next;
  terminals.value = terminals.value.slice(-next);
}

const terminalButton = useTemplateRef("terminalButton");

async function closeTerminal(key: string): Promise<void> {
  terminals.value = terminals.value.filter((terminal) => terminal.key !== key);
  if (terminals.value.length) return;
  side.value = null;
  layout.value = 1;
  await nextTick();
  terminalButton.value?.focus();
}

const pill = useTemplateRef("pill");

// The profile moves only when the user opens or closes it with the hand. When another page or a file takes its place, it changes at once.
const profileOpens = 0.38;
const profileCloses = 0.32;
const middlePart = useTemplateRef("middlePart");
const conversationSlide = createSlide(mover, 2);
let profileWay: Way = "still";
const profileOpening = createOpening({
  piece: mover.piece(),
  way: () => {
    const way = profileWay;
    profileWay = "still";
    if (way !== "moves") conversationSlide.stop();
    return way;
  },
  away: (element: HTMLElement) => ({ right: element.offsetWidth }),
  opens: profileOpens,
  closes: profileCloses,
});

// The names at the top, and the messages with the field.
function partsOfConversation(): readonly Slid[] {
  return [[".names", ".names"], [".conversation", ".talk"]].flatMap(([moved = "", inside = ""]) => {
    const element = middlePart.value?.querySelector<HTMLElement>(moved);
    const text = middlePart.value?.querySelector<HTMLElement>(inside);
    return element && text ? [{ element, left: () => text.getBoundingClientRect().left }] : [];
  });
}

// The conversation has its new width at once, and what is inside goes to its new place together with the profile.
async function showProfile(isShowing: boolean): Promise<void> {
  const way = wayOf(isByHand());
  profileWay = way;
  if (way === "moves") conversationSlide.hold(partsOfConversation());
  side.value = isShowing ? "profile" : null;
  await nextTick();
  profileWay = "still";
  conversationSlide.go(way, isShowing ? profileOpens : profileCloses);
}

function openProfileOf(bot: number): void {
  showBot(bot, null, null, { isToWrite: false });
  void showProfile(true);
}

function toggleProfile(): void {
  void showProfile(shownSide.value !== "profile");
  files.closeText();
}

// The conversation of the bot that was archived gives its place to the next one of the list.
async function archiveBot(): Promise<void> {
  const before = inList();
  const isLast = lastChoice.hold();
  const archived = await archiving.confirm();
  if (archived !== null) void keepFocus();
  if (archived === null || openedBot.value?.id !== archived || middle.value.kind !== "conversation" || !isLast()) return;
  const at = before.findIndex(({ id }) => id === archived);
  const next = before[at + 1] ?? before[at - 1];
  if (next) showBot(next.id);
}

// What had the focus before the question can leave the page with the bot.
async function keepFocus(): Promise<void> {
  await nextTick();
  if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-key][tabindex='0'], .listRow[aria-current]")?.focus();
}

// What stops it is said in its conversation.
function turnOnBack(bot: number): void {
  archiving.forget();
  showBot(bot);
  void teamActions.send(`bot ${bot}`, () => changeBot(ask, bot, "start"));
}

async function folderChanged(bot: number, text: string): Promise<void> {
  teamActions.forgetFolder();
  folderChanges.end(bot, text);
  oldModels.of(bot).forget();
  void oldModels.of(bot).read();
  await nextTick();
  if (openedBot.value?.id === bot) (document.getElementById("folder-of-bot") ?? document.querySelector<HTMLElement>(".conversation .write textarea"))?.focus();
}

async function closeFile(): Promise<void> {
  const anchor = openedFile.value?.asked.anchor;
  files.closeText();
  see();
  await nextTick();
  (anchor?.isConnected ? anchor : pill.value)?.focus({ preventScroll: true });
}

// A browser that gives no focus to a button that was clicked has none to give back, and leaves it in the closed dialog. It can also say late that the dialog closed, when the user is already in another place.
function closePicture(): void {
  if (isFocusLost()) openedPicture.value?.asked.anchor.focus({ preventScroll: true });
  files.closePicture();
}

const isFocusLost = (): boolean => {
  const { activeElement } = document;
  return !activeElement || activeElement === document.body || activeElement.closest("dialog:not([open])") !== null;
};

// A message that waited is drawn again in the conversation when it arrives, so its image is looked for only now.
const imageInPage = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-image="${id}"]`)].find((one) => one.checkVisibility());

function closeImage(): void {
  if (isFocusLost()) imageInPage(largeImage.value?.from.clicked ?? "")?.querySelector("button")?.focus({ preventScroll: true });
  sentImages.close();
}

async function removeImage(): Promise<void> {
  const image = await sentImages.remove();
  if (!image) return;
  await nextTick();
  const message = imageInPage(image)?.closest<HTMLElement>(".said, .waitingOne");
  if (!message) return;
  message.tabIndex = -1;
  message.focus({ preventScroll: true });
}

function closeProfile(): void {
  void showProfile(false);
  pill.value?.focus();
}

async function showInProfile(part: "work-of-bot" | "reminders-of-bot"): Promise<void> {
  side.value = "profile";
  files.closeText();
  await nextTick();
  const heading = document.getElementById(part);
  heading?.scrollIntoView({ block: "start" });
  heading?.focus({ preventScroll: true });
}

function toggleList(): void {
  if (isNarrow(width.value)) {
    isListOver.value = !isListOver.value;
    return;
  }
  const isOpening = isSmall.value;
  if (isOpening && closesByItself(width.value, shownSide.value)) {
    side.value = null;
    files.closeText();
  }
  isListClosed.value = !isOpening;
  saveClosed(isListClosed.value, localStorage);
}

function chooseList(next: ListSize): void {
  isListClosed.value = next.isSmall;
  saveClosed(next.isSmall, localStorage);
  // The width from before stays for when the names come back.
  if (next.isSmall) return;
  chosenWidth.value = next.width;
  saveWidth(next.width, localStorage);
}

function canOpen(place: Place): boolean {
  if (place.kind === "terminal") return rowAt(place.address) !== null;
  return place.kind !== "room" || (state.value?.rooms ?? []).some(({ id }) => id === place.room);
}

function showBot(id: number, target: Target | null = null, saved: SavedText | null = null, showing: Showing = { isToWrite: true }): void {
  if (bots.value.some((bot) => bot.id === id)) showConversationOf(id, { ...showing, target, saved });
}

function openPlace(place: Place): void {
  if (place.kind === "terminal") {
    const row = rowAt(place.address);
    if (row) void openTerminal(row);
    return;
  }
  if (place.kind === "usage") return openPage("usage");
  if (place.kind === "room") return place.thread === undefined ? showRoom(place.room, place.message, true) : showThread(place.room, place.thread, place.message);
  if (place.kind === "conversation") return showBot(place.bot, place.target, null, { isToWrite: true, isToAnswer: place.isToAnswer ?? false });
  openCard(place);
}

function showCard(card: { readonly project: number; readonly number: number; readonly isToAnswer?: boolean; readonly comment?: number | null }): void {
  lastChoice.choose();
  wantedCard.value = { ...card, opener: document.activeElement, isLast: lastChoice.hold() };
}

const wantedOnBoard = shallowRef<{ readonly number: number; readonly isLast: () => boolean } | null>(null);
function showOnBoard(card: { readonly project: number; readonly number: number }): void {
  enter(card.project);
  if (isShown("board")) lastChoice.choose();
  else openPage("board");
  wantedOnBoard.value = { number: card.number, isLast: lastChoice.hold() };
}

const openCard = ({ project: ofCard, number, isToAnswer = false }: { readonly project: number; readonly number: number; readonly isToAnswer?: boolean }) => showCard({ project: ofCard, number, isToAnswer });

async function openMessage(ofProject: number, bot: number, { id, piece }: Pick<SearchResult, "id" | "piece">, from: "search" | "quote" = "search"): Promise<void> {
  lastChoice.choose();
  const sent = await lastChoice.wait(searchRequests(ask).message(ofProject, bot, id));
  if (sent) showBot(bot, sent.kind === "done" ? sent.answer.target : null, savedText(sent, piece, from));
}

function openQuote(bot: number, { message, start }: ShownQuote): void {
  const ofBot = bots.value.find(({ id }) => id === bot)?.project;
  if (ofBot !== undefined) void openMessage(ofBot, bot, { id: message, piece: { text: start, matches: [], isCutBefore: false, isCutAfter: false } }, "quote");
}

function openResult(ofProject: number, result: SearchResult): void {
  const { id, kind, place } = result;
  if (place.kind === "room") return place.thread === undefined ? showRoom(place.room, kind === "message" ? id : null, true) : showThread(place.room, place.thread, id);
  if (place.kind === "card") return showCard({ project: ofProject, number: place.number, comment: kind === "comment" ? id : null });
  if (kind === "bot") return showBot(place.bot);
  void openMessage(ofProject, place.bot, result);
}

// Behind an open dialog the page stays, because the dialog belongs to it.
function lookAtInbox(): void {
  if (!document.querySelector("dialog[open]") && !isShown("inbox")) openPage("inbox");
}

const inboxSection = useTemplateRef("inboxSection");
let lastNeed: LastOpened | null = null;

function openNeed(need: Need): void {
  lastNeed = { key: need.key, at: needs.value.findIndex(({ key }) => key === need.key) };
  isListOver.value = false;
  // With two or four terminals the middle has no room, and each terminal comes back with its button.
  if (isWithoutMiddle.value) side.value = null;
  const next = destinationOf(need, { bots: bots.value, rooms: rooms.value }, (address) => rowAt(address) !== null);
  if (next.kind === "inbox") return void inboxSection.value?.goTo(need.key);
  if (next.kind === "conversation") return showBot(next.bot, null, null, { isToWrite: true, isToTerminal: next.isToTerminal });
  openPlace(next.place);
}

const isCardShown = ({ shown: { place } }: Need) => place?.kind === "card" && isOpenCard(place);

async function openNextNeed(): Promise<void> {
  const next = nextOf(needs.value, (need) => isCardShown(need) || isNeedHere(need), lastNeed);
  if (!next) return;
  if (!isCardShown(next)) {
    if (await closeOpenCard()) openNeed(next);
  } else if (next.shown.place?.kind === "card" && next.shown.place.isToAnswer) focusWork(true);
}

const releaseName = () => (isNamePressed.value = false);

function press(event: KeyboardEvent): void {
  const isInTerminal = event.target instanceof Element && event.target.closest(".screen") !== null;
  if (isNextKey(event, { isApple: onApple, isInTerminal })) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void openNextNeed();
    return;
  }
  if (!opensSearch(event, { isApple: onApple, isInTerminal }) || !projects.value.length || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  event.stopPropagation();
  openSearch();
}

function leave(event: KeyboardEvent): void {
  const isInTerminal = event.target instanceof Element && event.target.closest(".screen") !== null;
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || isInTerminal || document.querySelector("dialog[open]")) return;
  if (isListOver.value) isListOver.value = false;
  else if (shownSide.value === "file") void closeFile();
  else if (shownSide.value === "profile") closeProfile();
}

const look = () => {
  isVisible.value = document.visibilityState === "visible";
  see();
};
const arrive = ({ state: ofStep }: PopStateEvent) => steps.arrive(ofStep);
const measure = () => (width.value = window.innerWidth);

watch(
  () => [middle.value.kind === "conversation" && !isWithoutMiddle.value, isVisible.value, openedRoom.value?.id, openedRoom.value?.lastMessage, openedRoom.value?.lastThreadMessage, openedThread.value] as const,
  ([isRoomShown, isPageVisible]) => {
    if (seeShown(openedRoom.value, { isShown: isRoomShown, isVisible: isPageVisible, isInThread: openedThread.value !== null }, localStorage)) seenRooms.value += 1;
  },
  { immediate: true },
);

const writes = (event: Event) => beginsToWrite(event) && lastChoice.write();
for (const type of ["keydown", "input", "pointerdown"]) document.addEventListener(type, writes, { capture: true });
document.addEventListener("keydown", press, { capture: true });
for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, releaseName, { capture: true });
document.addEventListener("keydown", leave);
document.addEventListener("visibilitychange", look);
window.addEventListener("resize", measure);
window.addEventListener("popstate", arrive);

function changeConnection(next: Connection): void {
  connection.value = next;
  if (next === "refused") tellRefused();
}

// The server says it once, and the page doesn't try again.
function tellRefused(): void {
  const own = known.value?.id;
  keptTexts.flush();
  hasTextLeft.value = own !== undefined && (keptTexts.names(own, "").length > 0 || hasDraft(own, () => localStorage));
  if (!isToldOutside({ isHidden: document.visibilityState === "hidden", hadState: state.value !== null, isAllowed: "Notification" in window && Notification.permission === "granted" })) return;
  const { title, body, tag } = refusedNotice;
  try {
    new Notification(title, { body, tag }).addEventListener("click", () => window.focus());
  } catch {
    // Some browsers allow notices and refuse to create one here. The page and its title say it too.
  }
}

if (token !== null) followServer({ ...serverAt(location, token), onState: show, onConnection: changeConnection });
const clock = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => {
  clearInterval(clock);
  for (const type of ["keydown", "input", "pointerdown"]) document.removeEventListener(type, writes, { capture: true });
  document.removeEventListener("keydown", press, { capture: true });
  for (const type of ["pointerup", "pointercancel"]) document.removeEventListener(type, releaseName, { capture: true });
  document.removeEventListener("keydown", leave);
  document.removeEventListener("visibilitychange", look);
  window.removeEventListener("resize", measure);
  window.removeEventListener("popstate", arrive);
});
</script>

<template>
  <h1 class="hidden">agents-guild</h1>
  <p class="hidden" role="status">{{ refusal?.hadState ? pasteTitle(refusal) : "" }}</p>
  <div class="app" :class="{ isSmall, isListOver, withoutMiddle: isWithoutMiddle, isLost: state && !areAgentsLive }" :style="{ '--list': isNarrow(width) ? undefined : `${listSize.width}px` }">
    <aside class="side" aria-label="Bots and rooms">
      <div class="top">
        <button type="button" class="round" :aria-label="isSmall ? 'Open the list' : 'Close the list'" :title="isSmall ? 'Open the list' : 'Close the list'" :aria-expanded="!isSmall" @click="toggleList"><Icon name="list" /></button>
        <button type="button" class="seek" :disabled="!projects.length" aria-label="Search" :title="shortcutText(onApple)" @click="openSearch"><Icon name="search" /><span>Search</span><kbd>{{ shortcutName(onApple) }}</kbd></button>
        <MenuButton v-if="state" button-class="round" label="New" :items="newForms" :chosen="null" @choose="(chosen) => openNew(chosen as FormKind | 'category')"><Icon name="plus" /></MenuButton>
      </div>
      <BotList v-if="state" :projects="projects" :categories="categories" :waits-of="waitsOfBots" :bots="notArchived" :row-of="rowOfBots" :marks-of="marksOfProject" :chosen="opened" :page="shownPage" :is-covered="middle.kind !== 'conversation'" :others="attentionText(otherRows)" :is-closed="isSmall" :ask="ask" @archive="archiving.ask" @open="openFromList" @page="openPage" />
      <div v-else class="rows bonesOfRows">
        <p class="hidden" role="status">{{ connection === "connecting" ? "Reading the bots…" : "" }}</p>
        <template v-if="connection !== 'refused'"><span v-for="row in 5" :key="row" /></template>
      </div>
      <ListNotices @turn-on="turnOnBack" @open-usage="openPage('usage')" :texts="notices" :team="known" :created="createdTexts" :now="noon" :is-closed="isSmall" :ask="ask" @see="(id) => { wantedRestore = { id }; if (!isShown('others')) openPage('others'); }" @drop="(text) => (createdBots = withoutText(createdBots, text))" @open-list="toggleList" @lost="bar?.querySelector('button')?.focus()" />
      <div v-if="state?.team" ref="bar" class="dock">
        <button v-for="page in inBar" :key="page" type="button" :aria-pressed="isShown(page) || (page === 'rooms' && middle.kind === 'conversation' && opened?.kind === 'room')" :aria-label="nameInBar(page)" :title="nameInBar(page)" @keydown.enter="ignoreRepeat" @click="openPage(page)"><Icon :name="page" /><span>{{ pageNames[page] }}</span><span v-if="page === 'rooms' && newRooms.length" class="newDot" /></button>
      </div>
      <ListEdge v-if="hasEdge" :size="listSize" :most="longestList" @small="(isNowSmall) => (isListClosed = isNowSmall)" @choose="chooseList" @toggle="toggleList" />
    </aside>
    <div v-if="isListOver" class="scrim" @click="isListOver = false" />
    <main v-show="!isWithoutMiddle" ref="middlePart" :class="{ hasPasteAddress: refusal?.hadState }">
      <div class="head" :class="{ hasBack: middle.kind === 'conversation' && openedThread !== null }">
        <button v-if="middle.kind === 'conversation' && openedRoom && openedThread !== null" type="button" class="back" :aria-label="`Back to ${openedRoom.name}`" :title="`Back to ${openedRoom.name}`" @click="leaveThread(openedRoom.id, openedThread)"><Icon name="back" /><span class="cut">{{ openedRoom.name }}</span></button>
        <div class="names" @pointerenter="isOverNames = true" @pointerleave="isOverNames = false" @pointerdown="isNamePressed = true">
          <button v-if="middle.kind === 'conversation' && openedName !== null" ref="pill" type="button" class="cap" :aria-expanded="shownSide === 'profile'" :aria-label="`${openedThread === null ? '' : 'Thread · '}${openedName}, profile`" @click="toggleProfile">
            <BotPicture v-if="openedBot" :bot="openedBot.id" :size="26" :face="rowOfBots.get(openedBot.id)?.face ?? 'awake'" is-live /><RoomPicture v-else-if="openedRoom" :members="openedRoom.members" :size="28" /><span class="cut">{{ openedThread === null ? "" : "Thread · " }}{{ openedName }}</span>
          </button>
          <MenuButton v-else-if="shownPage && inBar.some((page) => page === shownPage) && projects.length > 1" button-class="cap" :items="projects.map(({ id, name }) => ({ id, text: isShown('rooms') ? withNew(name, newRooms.filter((room) => room.project === id).length) : name }))" :chosen="project" @choose="(id) => enter(Number(id))"><Icon :name="shownPage as 'rooms' | 'board' | 'team' | 'notes' | 'usage'" /><span class="cut">{{ pageNames[shownPage] }} · {{ projectNamed(project)?.name }}</span><Icon name="down" /></MenuButton>
          <p v-else-if="shownPage" class="cap"><Icon :name="shownPage === 'others' ? 'terminal' : shownPage" /><span class="cut">{{ pageNames[shownPage] }}</span></p>
          <p v-else-if="middle.kind === 'form'" class="cap"><Icon name="plus" /><span class="cut">{{ formTitle(middle.form) }}</span></p>
          <NeedsLine v-if="!isShown('inbox')" :needs="elsewhere" :has-one-here="elsewhere.length < steady.length" :now="now" :is-apple="onApple" @open="openNeed" @inbox="lookAtInbox" @lost="pill?.focus()" />
        </div>
        <div class="atEnd">
          <button v-if="middle.kind !== 'conversation'" type="button" class="round" :aria-label="openedName === null ? 'Close' : `Close and go back to ${openedName}`" title="Close" @click="goTo({ kind: 'conversation' })"><Icon name="close" /></button>
          <button v-else-if="ownTerminal && !isOwnTerminalOpen && openedBot?.model.change?.kind !== 'changing'" ref="terminalButton" type="button" class="named" :aria-label="`Open the terminal of ${openedName}`" title="Terminal" :disabled="!ownTerminal.isReachable" @click="openTerminal(ownTerminal)"><Icon name="terminal" /><span>Terminal</span></button>
          <InboxButton v-if="state?.team && !isMiddleCovered" ref="inboxButton" :waits="waits" :ended="endedIn(away)" :is-open="isShown('inbox')" @open="openPage('inbox')" />
        </div>
      </div>
      <PasteAddress v-if="refusal" :title="pasteTitle(refusal)" :text="pasteText(refusal, origin)" :origin="origin" :is-first="!refusal.hadState" :status-of="statusOfToken" @open="openWithToken" />
      <KeepAlive :max="mostKeptConversations">
        <ConversationSection v-if="middle.kind === 'conversation' && !isWithoutMiddle && known && openedBot && opened?.kind === 'bot' && suggested.has(openedBot.project)" :key="`${known.id} bot ${openedBot.id}`" :team="known" :bot="openedBot" :project="suggested.get(openedBot.project)!" :chosen="opened" :row="rowOfBots.get(openedBot.id)!" :agent="ownTerminal" :rows="rows" :are-agents-live="areAgentsLive" :is-connected="isConnected" :now="now" :noon="noon" :mark="state?.board ?? null" :ask="ask" @open-card="openCard" @open-quote="openQuote" @open-other="({ bot, target }) => showBot(bot, target)" @open-terminal="openTerminal" @show-work="showInProfile('work-of-bot')" @show-reminders="showInProfile('reminders-of-bot')" />
        <RoomPanel v-else-if="middle.kind === 'conversation' && !isWithoutMiddle && known && openedRoom && opened?.kind === 'room' && suggested.has(openedRoom.project)" :key="`${known.id} room ${openedRoom.id} ${openedThread ?? ''}`" :team="known.id" :room="openedRoom" :chosen="opened" :bots="bots" :rows="rowOfBots" :limits="callsAtLimit" :noon="noon" :are-agents-live="areAgentsLive" :is-connected="isConnected" :requests="requestsOfRooms" :prefixes="prefixes" :mark="state?.board ?? null" :project="suggested.get(openedRoom.project)!" :ask="ask" @open-card="openCard" @open-conversation="(bot) => showBot(bot, null, null, {})" :is-visible="isVisible" :inbox="state?.inbox?.lines ?? []" @open-message="(message) => openedRoom && (openedThread === null ? showRoom(openedRoom.id, message) : showThread(openedRoom.id, openedThread, message, false))" @open-thread="(first) => openedRoom && showThread(openedRoom.id, first)" @gone="(first) => openedRoom && leaveGoneThread(openedRoom.id, first)" />
      </KeepAlive>
      <div v-if="middle.kind === 'conversation' && !openedName && known && !opened" class="blank first">
        <template v-if="projects.length">
          <p class="title">Make your first bot</p>
          <p>A bot has a name, a job and a folder. It works in its own terminal and asks you when it needs something.</p>
          <button type="button" class="main" @click="openForm('bot')">New bot</button>
          <button type="button" @click="openForm('setup')">Team from a file</button>
        </template>
        <template v-else>
          <p class="title">Create a project, and then its bots.</p>
          <button type="button" class="main" @click="openForm('project')">New project</button>
          <button type="button" @click="openForm('setup')">Team from a file</button>
        </template>
      </div>
      <Teleport v-if="fileNote" :to="noteDialog ?? 'body'" :disabled="!noteDialog">
        <FileNote :note="fileNote" @again="fileNote && (fileNote.isOutside ? files.openOutside(fileNote.asked) : files.open(fileNote.asked))" @here="fileNote && files.open(fileNote.asked)" @hide="files.hideNote" @leave="files.forget" />
      </Teleport>
      <div v-if="state" v-show="middle.kind !== 'conversation'" class="page">
        <InboxSection v-if="state.team" ref="inboxSection" v-show="isShown('inbox')" class="narrowPage" :is-connected="isConnected" :is-shown="isShown('inbox')" :inbox="state.inbox" :away="away" :team="state.team" :rooms="state.rooms ?? []" :rows="rows" :are-agents-live="areAgentsLive" :now="now" :ask="ask" :can-open="canOpen" @open="openPlace" @look="lookAtInbox" @read-night="readAway" />
        <OthersSection v-if="usedPages.has('others')" v-show="isShown('others')" :state="state" :team="known" :rows="otherRows" :are-agents-live="areAgentsLive" :now="now" :wanted-restore="wantedRestore" :ask="ask" @open="openTerminal" />
        <RoomsSection v-if="usedPages.has('rooms') && state.team" v-show="isShown('rooms')" class="narrowPage" :rooms="rooms" :bots="bots" :project="project" :new-rooms="newRoomIds" :now="noon" @open="(room) => showRoom(room, null, true)" @create="openForm('room')" />
        <BoardSection v-if="usedPages.has('board') && state.team" v-show="isShown('board')" :team="state.team" :project="project" :mark="state.board" :is-shown="isShown('board')" :wanted="wantedOnBoard" :ask="ask" @open-card="openCard" />
        <PauseLine v-if="isShown('team') && known && (known.queue.pause || notArchived.length)" :pause="known.queue.pause" :work="workText(notArchived.length, workingBots)" :projects="projects.length" :now="noon" :ask="ask" />
        <TeamChart v-if="isShown('team') && known" :bots="notArchived.filter((bot) => bot.project === project)" :categories="project === null ? [] : (categoriesOf(project)?.categories ?? [])" :row-of="(bot) => rowOfBots.get(bot)" :is-connected="isConnected" :ask="ask" @open="(bot) => showBot(bot, null, null, {})" />
        <ArchivedBots v-if="isShown('team') && known" :key="project ?? 0" :bots="bots.filter((bot) => bot.project === project)" :row-of="(bot) => rowOfBots.get(bot)" :is-connected="isConnected" :now="noon" :ask="ask" @open="(bot) => showBot(bot, null, null, {})" />
        <NotesSection v-if="usedPages.has('notes') && state.team" v-show="isShown('notes')" class="narrowPage" :team="state.team" :project="project" :mark="state.notes" :is-shown="isShown('notes')" :now="now" :ask="ask" />
        <UsageSection v-if="usedPages.has('usage') && state.team" v-show="isShown('usage')" class="narrowPage" :project="project" :mark="state.usage" :is-shown="isShown('usage')" :ask="ask" />
        <div v-for="one in forms" v-show="isFormShown(one)" :key="`${one.form} ${one.project}`" class="narrowPage form" :class="{ isWide: one.form === 'setup' }">
          <TaskForm v-if="one.form === 'task'" :team="known?.id ?? null" :ask="ask" :workspaces="state.workspaces" :now="now" @close="closeForm(one)" />
          <ProjectForm v-else-if="one.form === 'project'" :ask="ask" @created="(id, isLast) => projectCreated(one, id, isLast)" @close="closeForm(one)" />
          <SetupPage v-else-if="one.form === 'setup' && known" :team="known" :is-shown="isFormShown(one)" :is-connected="isConnected" :ask="ask" @open-profile="openProfileOf" />
          <template v-for="ofForm in projects.filter(({ id }) => id === one.project)" :key="ofForm.id">
            <BotForm v-if="one.form === 'bot' && known" :team="known.id" :now="now" :project="ofForm" :agents="known.agents" :next-number="Math.max(0, ...bots.map(({ id }) => id)) + 1" :ask="ask" @close="(notice, created) => closeBotForm(one, notice, created)" />
            <RoomForm v-else-if="one.form === 'room'" :project="ofForm" :bots="notArchived" :requests="requestsOfRooms" @created="(id, isLast) => roomCreated(one, id, isLast)" @close="closeForm(one)" />
          </template>
        </div>
      </div>
    </main>
    <Transition :css="false" @enter="(element, done) => profileOpening.enter(element as HTMLElement, done)" @leave="(element, done) => profileOpening.leave(element as HTMLElement, done)">
      <aside v-if="shownSide === 'profile'" class="profile" :aria-label="`Profile of ${openedName}`">
        <div class="atEnd"><button type="button" class="round" aria-label="Close the profile" title="Close the profile" @click="closeProfile"><Icon name="close" /></button></div>
        <ArchivedProfile v-if="openedBot && isArchived(openedBot)" :key="openedBot.id" :bot="openedBot" :row="rowOfBots.get(openedBot.id)!" :project="projectNamed(openedBot.project)?.name ?? ''" :is-connected="isConnected" :now="noon" :ask="ask" />
        <BotProfile v-else-if="openedBot" :sends-during-work="projects.find(({ id }) => id === openedBot?.project)?.sendsDuringWork ?? null" :is-only-project="projects.length < 2" :categories="categoriesOf(openedBot.project)" :category-changes="known?.categoryChanges ?? []" @categories="shownCategories = { project: openedBot.project, isFromBot: true }" @choose="chooseConversation" :mark="state?.board ?? null" :is-connected="isConnected" :is-paused="Boolean(known?.queue.pause)" :key="openedBot.id" :bot="openedBot" :bots="bots" :project="projectNamed(openedBot.project)?.name ?? ''" :row="rowOfBots.get(openedBot.id)!" :agent="ownTerminal" :are-agents-live="areAgentsLive" :now="now" :ask="ask" />
        <RoomProfile v-else-if="openedRoom" :key="openedRoom.id" :room="openedRoom" :bots="notArchived" :requests="requestsOfRooms" :ask="ask" />
      </aside>
    </Transition>
    <FilePane v-if="shownSide === 'file' && openedFile" :key="openedFile.id" :opened="openedFile" :bots="bots" @again="files.readAgain" @close="closeFile" />
    <TerminalGrid v-if="token !== null && isGridKept" v-show="shownSide === 'terminal'" ref="grid" :terminals="terminals" :layout="layout" :token="token" :ask="ask" :agents="state?.agents ?? []" :bots="bots" :rows="rows" :other="isWithoutMiddle && !isOwnTerminalOpen ? ownTerminal : null" @close="closeTerminal" @replace="replace" @layout="arrange" @open="openTerminal">
      <InboxButton v-if="state?.team && isMiddleCovered" :waits="waits" :ended="endedIn(away)" :is-open="false" @open="openInboxFromTerminals" />
    </TerminalGrid>
  </div>
  <CardWindow v-if="known && wantedCard" :team="known" :rooms="rooms" :mark="state?.board ?? null" :wanted="wantedCard" :is-connected="isConnected" :ask="ask" :board-behind="isShown('board') ? project : null" @show-in-board="showOnBoard" @cover="(isOpen) => (isCardOpen = isOpen)" />
  <SpokenItems :inbox="seenInbox ?? null" :team="readyTeam" />
  <LargeImage v-if="largeImage" :large="largeImage" :images="sentImages" @close="closeImage" @remove="removeImage" />
  <PictureDialog v-if="openedPicture" :key="openedPicture.id" :opened="openedPicture" :bots="bots" @close="closePicture" @turn="files.turn" />
  <CategoriesDialog v-if="openedCategories" :key="openedCategories.view.project" :view="openedCategories.view" :changes="known?.categoryChanges ?? []" :now="now" :project="projectNamed(openedCategories.view.project)?.name ?? ''" :bots="notArchived.filter((bot) => bot.project === openedCategories?.view.project)" :is-from-bot="openedCategories.isFromBot" :is-connected="isConnected" :ask="ask" @close="shownCategories = null" />
  <SearchDialog v-if="isSearching" v-model:project="searchedProject" :projects="projects" :ask="ask" :shortcut="shortcutText(onApple)" @open="openResult" @close="isSearching = false" />
  <FolderDialog v-if="known && folderBot" :key="folderBot.id" :bot="folderBot" :team="known" :was-missing="folderChanges.asked.value?.isMissing ?? false" :is-connected="isConnected" :ask="ask" @close="folderChanges.close" @changed="folderChanged" />
  <ArchiveQuestion v-if="archivedQuestion" :key="archivedQuestion.bot.id" :question="archivedQuestion.question" :bot="archivedQuestion.bot" :bots="bots" :rows="rows" :are-agents-live="areAgentsLive" @confirm="archiveBot" @close="archiving.close" @open-card="openCard" />
  <TeamQuestion v-if="known" :team="known" :rows="rows" :are-agents-live="areAgentsLive" :now="now" :ask="ask" />
</template>
