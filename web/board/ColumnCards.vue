<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import type { CardLineView } from "../../contract/board.ts";
import StillPicture from "../list/StillPicture.vue";
import { authorName, type Names } from "./text.ts";
import { waitLineText } from "./wait-text.ts";
import { lineText } from "./work.ts";

const { lines, visible, prefix, botName, epicNames, limited } = defineProps<{ readonly lines: readonly CardLineView[]; readonly visible: ReadonlySet<number>; readonly prefix: string; readonly botName: Names; readonly epicNames: ReadonlyMap<number, string>; readonly limited: ReadonlyMap<number, string> }>();
const emit = defineEmits<{
  open: [number: number];
  press: [event: KeyboardEvent, number: number];
  drag: [event: DragEvent, number: number];
  dragEnd: [];
  dropOn: [event: DragEvent, number: number];
}>();

// A card says the minutes that passed, so its line doesn't change each second.
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 10_000);
onUnmounted(() => clearInterval(clock));
const limitLine = (text: string | undefined) => (text ? ({ text, tone: "waits" } as const) : null);
const texts = computed(() => new Map(lines.map(({ number, work }) => [number, limitLine(limited.get(number)) ?? waitLineText(work, prefix) ?? lineText(work, now.value)])));

const namesOf = ({ bot, approval }: CardLineView) => `${bot === null ? "" : botName(bot)} ${approval ? authorName(approval.author, botName) : ""}`;
const epicOf = ({ epic }: CardLineView) => (epic === null ? undefined : epicNames.get(epic));
</script>

<template>
  <ul>
    <li v-for="line in lines" v-show="visible.has(line.number)" :key="line.number" v-memo="[line.version, line.approval?.hasChangedSince, namesOf(line), epicOf(line), texts.get(line.number)?.text, prefix, visible.has(line.number)]" draggable="true" @dragstart="emit('drag', $event, line.number)" @dragend="emit('dragEnd')" @drop.stop="emit('dropOn', $event, line.number)">
      <button type="button" class="card" :data-card="line.number" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" @click="emit('open', line.number)" @keydown="emit('press', $event, line.number)">
        <span class="details">{{ prefix }}-{{ line.number }}</span>
        <span class="name">{{ line.title }}</span>
        <span v-if="texts.get(line.number)" class="run situation" :class="texts.get(line.number)?.tone">{{ texts.get(line.number)?.text }}</span>
        <span v-if="epicOf(line)" class="details epic">Epic: {{ epicOf(line) }}</span>
        <span class="details by"><StillPicture v-if="line.bot !== null" :bot="line.bot" :size="20" /><span>{{ line.bot === null ? "No bot" : botName(line.bot) }}<span class="more"><template v-if="line.priority">, {{ line.priority }}</template><template v-if="line.isFixed">, fixed</template></span></span></span>
        <span v-if="line.approval" :class="['details', 'approved', { review: line.approval.hasChangedSince }]">Approved by {{ authorName(line.approval.author, botName) }}<template v-if="line.approval.hasChangedSince">, changed after that</template></span>
      </button>
    </li>
  </ul>
</template>
