<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import type { CardLineView } from "../../contract/board.ts";
import StillPicture from "../list/StillPicture.vue";
import { approverName } from "./recorded.ts";
import type { Names } from "./text.ts";
import { waitLineText } from "./wait-text.ts";
import { lineText } from "./work.ts";

const { lines, visible, prefix, botName, epicNames, limited, isPaused } = defineProps<{ readonly lines: readonly CardLineView[]; readonly visible: ReadonlySet<number>; readonly prefix: string; readonly botName: Names; readonly epicNames: ReadonlyMap<number, string>; readonly limited: ReadonlyMap<number, string>; readonly isPaused: boolean }>();
const emit = defineEmits<{
  open: [number: number];
  press: [event: KeyboardEvent, number: number];
  take: [event: PointerEvent, number: number];
}>();

// A card says the minutes that passed, so its line doesn't change each second.
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 10_000);
onUnmounted(() => clearInterval(clock));
const limitLine = (text: string | undefined) => (text ? ({ text, tone: "waits" } as const) : null);
const texts = computed(() => new Map(lines.map(({ number, work }) => [number, limitLine(limited.get(number)) ?? waitLineText(work, prefix, now.value) ?? lineText(work, now.value, isPaused)])));

const namesOf = ({ bot, approval }: CardLineView) => `${bot === null ? "" : botName(bot)} ${approval ? approverName(approval.author, botName) : ""}`;
const epicOf = ({ epic }: CardLineView) => (epic === null ? undefined : epicNames.get(epic));
</script>

<template>
  <ul>
    <li v-for="line in lines" v-show="visible.has(line.number)" :key="line.number" v-memo="[line.version, line.approval?.hasChangedSince, namesOf(line), epicOf(line), texts.get(line.number)?.text, prefix, visible.has(line.number)]">
      <button type="button" class="card" :data-card="line.number" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" @click="emit('open', line.number)" @pointerdown="emit('take', $event, line.number)" @keydown="emit('press', $event, line.number)">
        <span class="details">{{ prefix }}-{{ line.number }}</span>
        <span class="name">{{ line.title }}</span>
        <span v-if="texts.get(line.number)" class="run situation" :class="texts.get(line.number)?.tone">{{ texts.get(line.number)?.text }}</span>
        <span v-if="epicOf(line)" class="details epic">Epic: {{ epicOf(line) }}</span>
        <span class="details by"><StillPicture v-if="line.bot !== null" :bot="line.bot" :size="20" /><span>{{ line.bot === null ? "No bot" : botName(line.bot) }}<span class="more"><template v-if="line.priority">, {{ line.priority }}</template><template v-if="line.isFixed">, fixed</template></span></span></span>
        <span v-if="line.approval" :class="['details', 'approved', { review: line.approval.hasChangedSince }]">Approved by {{ approverName(line.approval.author, botName) }}<template v-if="line.approval.hasChangedSince">, changed after that</template></span>
      </button>
    </li>
  </ul>
</template>
