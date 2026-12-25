<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView, ProjectCategoriesView } from "../../contract/team.ts";
import { categoriesIn, partKey, partsOf, saveParts, stillThere, storedParts } from "../categories/groups.ts";
import Icon from "../Icon.vue";
import { waitsText } from "../inbox/waits.ts";
import type { Marks } from "../projects/marks.ts";
import { type BotRow, shortElapsed, spokenState } from "./bot-row.ts";
import { nextKey } from "./keys.ts";
import ListRow from "./ListRow.vue";
import { type Group, groupsOf, saveFolded, storedFolded } from "./order.ts";
import type { PageKind } from "./places.ts";
import { roomRow } from "./room-row.ts";
import { steady } from "./steady.ts";

type Place = { readonly kind: "bot" | "room"; readonly id: number };

const { projects, categories, rooms, bots, rowOf, waitsOf, chosen, page, now, isClosed, hasTeam } = defineProps<{
  readonly projects: readonly { readonly id: number; readonly name: string }[];
  readonly categories: readonly ProjectCategoriesView[];
  readonly rooms: readonly RoomView[];
  readonly bots: readonly BotView[];
  readonly rowOf: ReadonlyMap<number, BotRow>;
  readonly waitsOf: ReadonlyMap<number, number>;
  readonly marksOf: (project: number) => Marks;
  readonly newRooms: ReadonlySet<number>;
  readonly chosen: Place | null;
  readonly page: PageKind | null;
  readonly isCovered: boolean;
  readonly waits: number;
  readonly now: number;
  readonly others: string | null;
  readonly isClosed: boolean;
  readonly hasTeam: boolean;
}>();
const emit = defineEmits<{ open: [place: Place]; page: [page: PageKind] }>();

const millisecondsBeforeTheBox = 260;

const list = useTemplateRef("list");
const folded = ref(storedFolded(localStorage));
const foldedParts = shallowRef(storedParts(localStorage));
const groups = computed(() => groupsOf(projects, rooms, bots));
const hasHeadings = computed(() => projects.length > 1);
const isFolded = ({ project }: Group): boolean => hasHeadings.value && !isClosed && folded.value.has(project.id);
const iconOf = ({ isStep }: BotRow, text: string) => {
  if (!isStep) return null;
  return text === "Thinking" ? "thinking" : "terminal";
};
const nameOf = (bot: number): string => bots.find(({ id }) => id === bot)?.name ?? "A removed bot";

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
  rooms: group.rooms.map((room) => ({ room, ...roomRow(room, nameOf, now) })),
  parts: partsOf(group.bots, categoriesIn(categories, group.project.id)).map(({ id, name, bots: own }) => {
    const key = partKey(group.project.id, id);
    return { key, name, isFolded: name !== null && !isClosed && foldedParts.value.has(key), bots: linesOf(own), count: own.length, waits: own.reduce((sum, bot) => sum + (waitsOf.get(bot.id) ?? 0), 0), hasNew: own.some((bot) => rowOf.get(bot.id)?.mark === "new"), isHere: chosen?.kind === "bot" && own.some(({ id: bot }) => bot === chosen.id) };
  }),
})));

const keys = computed(() => [
  ...(hasTeam ? ["inbox"] : []),
  ...drawn.value.flatMap(({ project, rooms: ofRooms, parts, isFolded: isHidden }) => [
    ...(hasHeadings.value && !isClosed ? [`project ${project.id}`] : []),
    ...(isHidden ? [] : [...ofRooms.map(({ room }) => `room ${room.id}`), ...parts.flatMap((part) => [
      ...(part.name !== null && !isClosed ? [`category ${part.key}`] : []),
      ...(part.isFolded ? [] : part.bots.map(({ bot }) => `bot ${bot.id}`)),
    ])]),
  ]),
  "others",
]);

// The list is one stop of Tab: the row that had the focus last, or the open one.
const focused = ref<string | null>(null);
const current = computed(() => (page === "inbox" || page === "others" ? page : chosen && `${chosen.kind} ${chosen.id}`));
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
  const next = nextKey(keys.value, key, event.key);
  if (next === null) return;
  event.preventDefault();
  rowsShown().find(({ dataset }) => dataset["key"] === next)?.focus();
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
  const line = drawn.value.flatMap((group) => [...group.rooms.map(({ room, text }) => ({ key: `room ${room.id}`, name: room.name, text })), ...group.parts.flatMap((part) => part.bots).map(({ bot, row, text }) => ({ key: `bot ${bot.id}`, name: `${bot.name} · ${row.state}`, text: text === row.state ? "" : text }))]).find((one) => one.key === key);
  return line ?? null;
});
watch(() => isClosed, hideBox);
onUnmounted(() => {
  clearTimeout(holding);
  hideBox();
});
</script>

<template>
  <nav ref="list" class="rows" aria-label="Conversations" @keydown="press" @focusin="focusIn" @focusout="hideBox" @pointerover="({ target, pointerType }) => pointerType === 'mouse' && showBox(target, millisecondsBeforeTheBox)" @pointerleave="hideBox" @scroll.passive="hideBox">
    <button v-if="hasTeam" type="button" class="listRow short" data-key="inbox" :tabindex="tabindexOf('inbox')" :aria-current="page === 'inbox' ? 'true' : undefined" @click="emit('page', 'inbox')">
      <Icon name="inbox" /><span class="name" :class="{ hidden: isClosed }">Inbox</span><span v-if="waits" class="pill"><span aria-hidden="true">{{ waits }}</span><span class="hidden">, {{ waitsText(waits) }}</span></span>
    </button>
    <div v-for="group in drawn" :key="group.project.id" class="group" role="group" :aria-label="group.project.name">
      <button v-if="hasHeadings && !isClosed" type="button" class="heading" :data-key="`project ${group.project.id}`" :tabindex="tabindexOf(`project ${group.project.id}`)" :aria-expanded="!group.isFolded" @click="fold(group.project.id, !group.isFolded)">
        <Icon name="forward" /><span class="cut">{{ group.project.name }}</span>
        <span v-if="group.isFolded" class="inside">
          <span v-if="marksOf(group.project.id).waits" class="pill"><span aria-hidden="true">{{ marksOf(group.project.id).waits }}</span><span class="hidden">{{ waitsText(marksOf(group.project.id).waits) }}, </span></span>
          <span v-if="marksOf(group.project.id).hasNew" class="newInside"><Icon name="check" /><span class="hidden">new, </span></span>
          <span>{{ group.rooms.length + group.bots.length }}<span class="hidden"> inside</span></span>
        </span>
      </button>
      <template v-if="!group.isFolded">
        <ListRow v-for="{ room, text, when } in group.rooms" :key="`room ${room.id}`" :data-key="`room ${room.id}`" :tabindex="tabindexOf(`room ${room.id}`)" :name="room.name" :state="newRooms.has(room.id) ? 'new' : ''" :text="text" :right="when" :right-spoken="when" :icon="null" :bot="null" :members="room.members.join(' ')" :mark="newRooms.has(room.id) ? 'new' : null" face="awake" :is-chosen="!isCovered && current === `room ${room.id}`" :is-strong="false" :is-closed="isClosed" @open="emit('open', { kind: 'room', id: room.id })" />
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
            <ListRow v-for="{ bot, row, text, right, rightSpoken } in part.bots" :key="`bot ${bot.id}`" :data-key="`bot ${bot.id}`" :tabindex="tabindexOf(`bot ${bot.id}`)" :name="bot.name" :state="spokenState(row)" :text="text" :right="right" :right-spoken="rightSpoken" :icon="iconOf(row, text)" :bot="bot.id" members="" :mark="row.mark" :face="row.face" :is-chosen="!isCovered && current === `bot ${bot.id}`" :is-strong="row.isStrong" :is-closed="isClosed" @open="emit('open', { kind: 'bot', id: bot.id })" />
          </template>
        </div>
      </template>
    </div>
    <button type="button" class="listRow short last" data-key="others" :tabindex="tabindexOf('others')" :aria-current="page === 'others' ? 'true' : undefined" @click="emit('page', 'others')">
      <Icon name="terminal" /><span class="name" :class="{ hidden: isClosed }">Other terminals</span><span v-if="others" class="right" :class="{ hidden: isClosed }">{{ others }}</span>
    </button>
    <div v-if="box && boxText" class="rowBox" :style="{ top: `${box.top}px` }" aria-hidden="true">
      <p class="cut name">{{ boxText.name }}</p>
      <p v-if="boxText.text" class="text">{{ boxText.text }}</p>
    </div>
  </nav>
</template>
