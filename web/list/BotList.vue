<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BotView, ProjectCategoriesView } from "../../contract/team.ts";
import { categoriesIn, partKey, partsOf, saveParts, stillThere, storedParts } from "../categories/groups.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import { waitsText } from "../inbox/waits.ts";
import type { Marks } from "../projects/marks.ts";
import { type BotRow, shortElapsed, spokenState } from "./bot-row.ts";
import { nextKey } from "./keys.ts";
import ListRow from "./ListRow.vue";
import { type Group, groupsOf, saveFolded, storedFolded } from "./order.ts";
import PinMenu from "./PinMenu.vue";
import PinnedBot from "./PinnedBot.vue";
import { notPinnedOf, pinnedOf, pinState, shapeOf } from "./pins.ts";
import type { PageKind } from "./places.ts";
import { newText } from "./room-row.ts";
import { steady } from "./steady.ts";

const { projects, categories, bots, rowOf, waitsOf, chosen, page, isCovered, newRooms, ended, isClosed, hasTeam } = defineProps<{
  readonly projects: readonly { readonly id: number; readonly name: string }[];
  readonly categories: readonly ProjectCategoriesView[];
  readonly bots: readonly BotView[];
  readonly rowOf: ReadonlyMap<number, BotRow>;
  readonly waitsOf: ReadonlyMap<number, number>;
  readonly marksOf: (project: number) => Marks;
  readonly newRooms: number;
  // The cards that ended while the user was away.
  readonly ended: number;
  readonly chosen: { readonly kind: "bot" | "room"; readonly id: number } | null;
  readonly page: PageKind | null;
  readonly isCovered: boolean;
  readonly waits: number;
  readonly others: string | null;
  readonly isClosed: boolean;
  readonly hasTeam: boolean;
  readonly ask: Ask;
}>();
const emit = defineEmits<{ open: [bot: number]; page: [page: PageKind] }>();

const millisecondsBeforeTheBox = 260;

const list = useTemplateRef("list");
const folded = ref(storedFolded(localStorage));
const foldedParts = shallowRef(storedParts(localStorage));
const groups = computed(() => groupsOf(projects, notPinnedOf(bots)));
const hasHeadings = computed(() => projects.length > 1);
const isFolded = ({ project }: Group): boolean => hasHeadings.value && !isClosed && folded.value.has(project.id);
const iconOf = ({ isStep }: BotRow, text: string) => {
  if (!isStep) return null;
  return text === "Thinking" ? "thinking" : "terminal";
};

// The step of a turn is held for a second. The end of a turn and a question arrive at once.
const steps = shallowRef<ReturnType<typeof steady>["shown"]>(new Map());
let holding: ReturnType<typeof setTimeout> | undefined;
function settle(): void {
  clearTimeout(holding);
  const next = steady(steps.value, new Map([...rowOf].filter(([, row]) => row.isStep).map(([id, { text }]) => [id, text])), Date.now());
  steps.value = next.shown;
  if (next.isPending) holding = setTimeout(settle, 200);
}
watch(() => rowOf, settle, { immediate: true });

const linesOf = (own: readonly BotView[]) => own.flatMap((bot) => {
  const row = rowOf.get(bot.id);
  return row ? [{ bot, row, text: (row.isStep ? steps.value.get(bot.id)?.text : undefined) ?? row.text, right: row.elapsed === null ? (row.when ?? "") : shortElapsed(row.elapsed), rightSpoken: row.elapsed ?? row.when ?? "" }] : [];
});

const drawn = computed(() => groups.value.map((group) => ({
  ...group,
  isFolded: isFolded(group),
  parts: partsOf(group.bots, categoriesIn(categories, group.project.id)).map(({ id, name, bots: own }) => {
    const key = partKey(group.project.id, id);
    return { key, name, isFolded: name !== null && !isClosed && foldedParts.value.has(key), bots: linesOf(own), count: own.length, waits: own.reduce((sum, bot) => sum + (waitsOf.get(bot.id) ?? 0), 0), hasNew: own.some((bot) => rowOf.get(bot.id)?.mark === "new"), isHere: chosen?.kind === "bot" && own.some(({ id: bot }) => bot === chosen.id) };
  }),
})));

const pins = computed(() => linesOf(pinnedOf(bots)));
const shape = computed(() => shapeOf(pins.value.length));

const keys = computed(() => [
  ...pins.value.map(({ bot }) => `bot ${bot.id}`),
  ...(hasTeam ? ["inbox", "rooms"] : []),
  ...drawn.value.flatMap(({ project, parts, isFolded: isHidden }) => [
    ...(hasHeadings.value && !isClosed ? [`project ${project.id}`] : []),
    ...(isHidden ? [] : parts.flatMap((part) => [
      ...(part.name !== null && !isClosed ? [`category ${part.key}`] : []),
      ...(part.isFolded ? [] : part.bots.map(({ bot }) => `bot ${bot.id}`)),
    ])),
  ]),
  "others",
]);

// The list is one stop of Tab: the row that had the focus last, or the open one.
const focused = ref<string | null>(null);
const current = computed(() => {
  if (page === "inbox" || page === "others" || page === "rooms") return page;
  return chosen?.kind === "room" ? "rooms" : chosen && `bot ${chosen.id}`;
});
const isAtRooms = computed(() => page === "rooms" || (chosen?.kind === "room" && !isCovered));
const stop = computed(() => [focused.value, current.value].find((key) => key && keys.value.includes(key)) ?? keys.value[0]);
const tabindexOf = (key: string): number => (key === stop.value ? 0 : -1);
const rowsShown = () => [...(list.value?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
const keyAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-key]")?.dataset["key"] : undefined) ?? null;

function fold(project: number, isFolding: boolean): void {
  folded.value = new Set([...[...folded.value].filter((id) => id !== project), ...(isFolding ? [project] : [])]);
  saveFolded(folded.value, localStorage);
}

function foldPart(key: string, isFolding: boolean): void {
  const next = new Set([...[...foldedParts.value].filter((one) => one !== key), ...(isFolding ? [key] : [])]);
  foldedParts.value = stillThere(next, categories);
  saveParts(foldedParts.value, localStorage);
}

function press(event: KeyboardEvent): void {
  const key = keyAt(event.target);
  if (!key || event.metaKey || event.ctrlKey || event.altKey) return;
  const [kind, id] = key.split(" ");
  if (kind === "project" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    return fold(Number(id), event.key === "ArrowLeft");
  }
  if (kind === "category" && id && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    return foldPart(id, event.key === "ArrowLeft");
  }
  const beside = pins.value.some(({ bot }) => `bot ${bot.id}` === key) ? { ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown" }[event.key] : undefined;
  const next = nextKey(keys.value, key, beside ?? event.key);
  if (next === null) return;
  event.preventDefault();
  rowsShown().find(({ dataset }) => dataset["key"] === next)?.focus();
}

const focusRow = (key: string) => (rowsShown().find(({ dataset }) => dataset["key"] === key) ?? rowsShown().find(({ dataset }) => dataset["key"] === stop.value))?.focus();

// A bot that goes to the top, or comes back, keeps the focus that it had.
watch(() => pins.value.map(({ bot }) => bot.id).join(" "), () => {
  const key = list.value?.contains(document.activeElement) ? keyAt(document.activeElement) : null;
  if (key) void nextTick(() => list.value?.contains(document.activeElement) || focusRow(key));
});

const asked = shallowRef<{ readonly bot: number; readonly left: number; readonly top: number } | null>(null);
const askedBot = computed(() => bots.find(({ id }) => id === asked.value?.bot) ?? null);

function openMenu(event: MouseEvent): void {
  const [kind, id] = keyAt(event.target)?.split(" ") ?? [];
  if (kind !== "bot") return;
  event.preventDefault();
  hideBox();
  asked.value = { bot: Number(id), left: event.clientX, top: event.clientY };
}

async function closeMenu(): Promise<void> {
  const key = `bot ${asked.value?.bot}`;
  asked.value = null;
  await nextTick();
  focusRow(key);
}

function scrolled(): void {
  hideBox();
  asked.value = null;
}

const box = shallowRef<{ readonly key: string; readonly top: number } | null>(null);
let waiting: ReturnType<typeof setTimeout> | undefined;

function hideBox(): void {
  clearTimeout(waiting);
  box.value = null;
}

function showBox(target: EventTarget | null, wait: number): void {
  hideBox();
  const key = keyAt(target);
  const row = rowsShown().find(({ dataset }) => dataset["key"] === key);
  if (!isClosed || !key || !row) return;
  waiting = setTimeout(() => (box.value = { key, top: row.getBoundingClientRect().top }), wait);
}

function focusIn({ target }: FocusEvent): void {
  focused.value = keyAt(target);
  if (target instanceof Element && target.matches(":focus-visible")) showBox(target, 0);
}

const boxText = computed(() => {
  const key = isClosed ? box.value?.key : undefined;
  if (key === "inbox") return { name: "Inbox", text: "" };
  if (key === "others") return { name: "Other terminals", text: "" };
  if (key === "rooms") return { name: "Rooms", text: newText(newRooms) };
  const line = [...pins.value, ...drawn.value.flatMap((group) => group.parts.flatMap((part) => part.bots))].map(({ bot, row, text }) => ({ key: `bot ${bot.id}`, name: `${bot.name} · ${row.state}`, text: text === row.state ? "" : text })).find((one) => one.key === key);
  return line ?? null;
});
watch(() => isClosed, hideBox);
onUnmounted(() => {
  clearTimeout(holding);
  hideBox();
});
</script>

<template>
  <nav ref="list" class="conversations" aria-label="Conversations" @keydown="press" @focusin="focusIn" @focusout="hideBox" @pointerover="({ target, pointerType }) => pointerType === 'mouse' && showBox(target, millisecondsBeforeTheBox)" @pointerleave="hideBox" @contextmenu="openMenu">
    <ul v-if="pins.length" class="pins" aria-label="Pinned" :style="{ gridTemplateColumns: isClosed ? undefined : `repeat(${shape.columns}, minmax(0, ${shape.most}))` }" :class="{ isWide: shape.figure > 64 }" @scroll.passive="scrolled">
      <li v-for="{ bot, row } in pins" :key="bot.id"><PinnedBot :data-key="`bot ${bot.id}`" :tabindex="tabindexOf(`bot ${bot.id}`)" :bot="bot.id" :name="bot.name" :state="pinState(row)" :figure="shape.figure" :mark="row.mark" :face="row.face" :is-chosen="!isCovered && current === `bot ${bot.id}`" :is-closed="isClosed" @open="emit('open', bot.id)" /></li>
    </ul>
    <div class="rows" @scroll.passive="scrolled">
      <button v-if="hasTeam" type="button" class="listRow short" data-key="inbox" :tabindex="tabindexOf('inbox')" :aria-current="page === 'inbox' ? 'true' : undefined" @click="emit('page', 'inbox')">
        <Icon name="inbox" /><span class="name" :class="{ hidden: isClosed }">Inbox</span><span v-if="ended" class="endedCards"><span class="hidden">, </span><span :class="{ hidden: isClosed }">{{ ended }} ended</span></span><span v-if="waits" class="pill"><span aria-hidden="true">{{ waits }}</span><span class="hidden">, {{ waitsText(waits) }}</span></span>
      </button>
      <button v-if="hasTeam" type="button" class="listRow short" data-key="rooms" :tabindex="tabindexOf('rooms')" :aria-current="isAtRooms ? 'true' : undefined" @click="emit('page', 'rooms')">
        <Icon name="rooms" /><span class="name" :class="{ hidden: isClosed }">Rooms</span><span v-if="newRooms" class="newRooms"><span class="hidden">, </span><span :class="{ hidden: isClosed }">{{ newText(newRooms) }}</span></span>
      </button>
      <div v-for="group in drawn" :key="group.project.id" class="group" role="group" :aria-label="group.project.name">
        <button v-if="hasHeadings && !isClosed" type="button" class="heading" :data-key="`project ${group.project.id}`" :tabindex="tabindexOf(`project ${group.project.id}`)" :aria-expanded="!group.isFolded" @click="fold(group.project.id, !group.isFolded)">
          <Icon name="forward" /><span class="cut">{{ group.project.name }}</span>
          <span v-if="group.isFolded" class="inside">
            <span v-if="marksOf(group.project.id).waits" class="pill"><span aria-hidden="true">{{ marksOf(group.project.id).waits }}</span><span class="hidden">{{ waitsText(marksOf(group.project.id).waits) }}, </span></span>
            <span v-if="marksOf(group.project.id).hasNew" class="newInside"><Icon name="check" /><span class="hidden">new, </span></span>
            <span>{{ group.bots.length }}<span class="hidden"> inside</span></span>
          </span>
        </button>
        <template v-if="!group.isFolded">
          <div v-for="(part, at) in group.parts" :key="part.key" :role="part.name === null ? undefined : 'group'" :aria-label="part.name ?? undefined">
            <button v-if="part.name !== null && !isClosed" type="button" class="heading category" :class="{ isInside: hasHeadings, isHere: part.isFolded && part.isHere }" :data-key="`category ${part.key}`" :tabindex="tabindexOf(`category ${part.key}`)" :aria-expanded="!part.isFolded" @click="foldPart(part.key, !part.isFolded)">
              <Icon name="forward" /><span class="cut" :title="part.name">{{ part.name }}</span>
              <span v-if="part.isFolded" class="inside">
                <span v-if="part.waits" class="pill"><span aria-hidden="true">{{ part.waits }}</span><span class="hidden">{{ waitsText(part.waits) }}, </span></span>
                <span v-if="part.hasNew" class="newInside"><Icon name="check" /><span class="hidden">new, </span></span>
                <span>{{ part.count }}<span class="hidden"> inside</span></span>
              </span>
            </button>
            <div v-if="at > 0 && isClosed" class="betweenCategories"></div>
            <template v-if="!part.isFolded">
              <ListRow v-for="{ bot, row, text, right, rightSpoken } in part.bots" :key="`bot ${bot.id}`" :data-key="`bot ${bot.id}`" :tabindex="tabindexOf(`bot ${bot.id}`)" :name="bot.name" :state="spokenState(row)" :text="text" :right="right" :right-spoken="rightSpoken" :icon="iconOf(row, text)" :bot="bot.id" members="" :mark="row.mark" :face="row.face" :is-chosen="!isCovered && current === `bot ${bot.id}`" :is-strong="row.isStrong" :is-closed="isClosed" @open="emit('open', bot.id)" />
            </template>
          </div>
        </template>
      </div>
      <button type="button" class="listRow short last" data-key="others" :tabindex="tabindexOf('others')" :aria-current="page === 'others' ? 'true' : undefined" @click="emit('page', 'others')">
        <Icon name="terminal" /><span class="name" :class="{ hidden: isClosed }">Other terminals</span><span v-if="others" class="right" :class="{ hidden: isClosed }">{{ others }}</span>
      </button>
    </div>
    <PinMenu v-if="asked && askedBot" :key="`${asked.bot} ${asked.left} ${asked.top}`" :bot="askedBot" :bots="bots" :project="hasHeadings ? (projects.find(({ id }) => id === askedBot?.project)?.name ?? null) : null" :left="asked.left" :top="asked.top" :ask="ask" @close="asked = null" @back="closeMenu" />
    <div v-if="box && boxText" class="rowBox" :style="{ top: `${box.top}px` }" aria-hidden="true">
      <p class="cut name">{{ boxText.name }}</p>
      <p v-if="boxText.text" class="text">{{ boxText.text }}</p>
    </div>
  </nav>
</template>
