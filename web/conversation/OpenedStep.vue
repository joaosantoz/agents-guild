<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { useFiles } from "../files/provided.ts";
import { outsideTip } from "../files/outside-tip.ts";
import { opensOutside } from "../files/texts.ts";
import InlineButton from "../InlineButton.vue";
import { redrawIn } from "./step-place.ts";
import StepText from "./StepText.vue";
import { cutNotice, noResultText, type ReadStep, type Step, type StepLine, type StepRead } from "./steps.ts";

// `got` is what the group already knows of this step. `running` is the step that the bot works on now, if there is one.
const { step, line, got, bot, botName, running, read } = defineProps<{ readonly step: Step; readonly line: StepLine; readonly got: StepRead | null; readonly bot: number; readonly botName: string; readonly running: string | null; readonly read: ReadStep }>();
const emit = defineEmits<{ got: [read: StepRead | null] }>();

const millisecondsWithoutText = 300;
const root = useTemplateRef("root");
const files = useFiles();
const isSlow = ref(false);
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const answer = computed(() => (got?.kind === "read" && got.answer.kind === "open" ? got.answer : null));
const result = computed(() => (answer.value?.result && answer.value.result !== "tooLarge" && answer.value.result.text ? answer.value.result : null));
// Of a reading, the path says all that was asked.
const input = computed(() => (answer.value?.input.text && !(line.kind === "Read" && line.path) ? answer.value.input : null));
const isStillRunning = (): boolean => got?.kind === "read" && got.answer.state === "running";

async function ask(): Promise<void> {
  asked += 1;
  const own = asked;
  clearTimeout(timer);
  timer = setTimeout(() => void redrawIn(root.value, () => (isSlow.value = true)), millisecondsWithoutText);
  const next = await read(bot, step);
  if (own !== asked) return;
  clearTimeout(timer);
  // A second reading that failed leaves what is known.
  if (next.kind !== "read" && got?.kind === "read") return;
  await redrawIn(root.value, () => {
    isSlow.value = false;
    emit("got", next);
  });
}

async function tryAgain(): Promise<void> {
  root.value?.closest("li")?.querySelector("button")?.focus({ preventScroll: true });
  isSlow.value = false;
  emit("got", null);
  await ask();
}

function openFile(anchor: HTMLElement): void {
  if (line.path) void files?.open({ bot: { id: bot, name: botName }, file: { path: line.path, line: null }, anchor, among: [] });
}

onMounted(() => {
  if (got?.kind !== "read" || isStillRunning()) void ask();
});
// The bot went on, so the result can be there now.
watch(() => running, () => isStillRunning() && void ask());
onUnmounted(() => {
  asked += 1;
  clearTimeout(timer);
});
</script>

<template>
  <div ref="root" class="stepBody">
    <p v-if="!got && isSlow" role="status">Reading…</p>
    <p v-else-if="got?.kind === 'gone'">The agent didn't keep this step.</p>
    <p v-else-if="got?.kind === 'tooLarge'">This step is too large to show.</p>
    <p v-else-if="got?.kind === 'unreadable'" role="alert">This step can't be read now. <button type="button" class="link" @click="tryAgain">Try again</button></p>
    <p v-else-if="got?.kind === 'read' && got.answer.kind === 'closed'">Hidden, because it can be a secret</p>
    <template v-else-if="answer">
      <p v-if="line.path && files" class="stepPath"><InlineButton class="path" :data-path="line.path" :title="opensOutside(line.path) ? outsideTip : undefined" :aria-label="`Open ${line.path}`" @press="openFile">{{ line.path }}</InlineButton></p>
      <template v-if="input">
        <StepText :text="input.text" :label="line.isCode ? 'The command' : 'What was asked'" can-copy />
        <p v-if="cutNotice(line.isCode ? 'the command' : 'what was asked', input)">{{ cutNotice(line.isCode ? 'the command' : 'what was asked', input) }}</p>
      </template>
      <template v-if="result">
        <StepText :key="`${answer.state} ${result.characters}`" class="isResult" :text="result.text" label="The result" :starts-at-end="answer.state === 'failed' && !cutNotice('the result', result)" />
        <p v-if="cutNotice('the result', result)">{{ cutNotice("the result", result) }}</p>
      </template>
      <p v-if="noResultText(answer, running !== null)">{{ noResultText(answer, running !== null) }}</p>
    </template>
  </div>
</template>
