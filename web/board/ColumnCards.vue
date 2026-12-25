<script setup lang="ts">
import type { CardLineView } from "../../contract/board.ts";
import { lineText } from "./check-text.ts";
import { waitLineText } from "./wait-text.ts";
import { authorName, type Names } from "./text.ts";

const { lines, visible, prefix, botName, epicNames, now } = defineProps<{ readonly lines: readonly CardLineView[]; readonly visible: ReadonlySet<number>; readonly prefix: string; readonly botName: Names; readonly epicNames: ReadonlyMap<number, string>; readonly now: number }>();
const emit = defineEmits<{
  open: [number: number];
  press: [event: KeyboardEvent, number: number];
  drag: [event: DragEvent, number: number];
  dragEnd: [];
  dropOn: [event: DragEvent, number: number];
}>();

const namesOf = ({ bot, approval }: CardLineView) => `${bot === null ? "" : botName(bot)} ${approval ? authorName(approval.author, botName) : ""}`;
const epicOf = ({ epic }: CardLineView) => (epic === null ? undefined : epicNames.get(epic));
const workOf = ({ work }: CardLineView) => waitLineText(work, prefix) ?? lineText(work, now);
</script>

<template>
  <ul>
    <li v-for="line in lines" v-show="visible.has(line.number)" :key="line.number" v-memo="[line.version, line.approval?.hasChangedSince, namesOf(line), epicOf(line), workOf(line)?.text, prefix, visible.has(line.number)]" draggable="true" @dragstart="emit('drag', $event, line.number)" @dragend="emit('dragEnd')" @drop.stop="emit('dropOn', $event, line.number)">
      <button type="button" class="card" :data-card="line.number" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" @click="emit('open', line.number)" @keydown="emit('press', $event, line.number)">
        <span class="details">{{ prefix }}-{{ line.number }}</span>
        <span class="name">{{ line.title }}</span>
        <span v-if="epicOf(line)" class="details epic">Epic: {{ epicOf(line) }}</span>
        <span class="details">{{ line.bot === null ? "No bot" : botName(line.bot) }}<template v-if="line.priority">, {{ line.priority }}</template><template v-if="line.isFixed">, fixed</template></span>
        <span v-if="line.approval" :class="['details', { review: line.approval.hasChangedSince }]">Approved by {{ authorName(line.approval.author, botName) }}<template v-if="line.approval.hasChangedSince">, changed after that</template></span>
        <span v-if="workOf(line)" :class="['details', workOf(line)?.tone]">{{ workOf(line)?.text }}</span>
      </button>
    </li>
  </ul>
</template>
