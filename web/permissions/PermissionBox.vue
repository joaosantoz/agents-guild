<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import type { PermissionDecision } from "../../contract/permission.ts";
import type { BotView } from "../../contract/team.ts";
import { elapsedText } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import { isTooLongToRead, shownPath } from "./command-text.ts";
import WholeCommand from "./WholeCommand.vue";
import CommandLine from "./CommandLine.vue";
import { answersAfter, createPermissionModel } from "./model.ts";
import { permissionRequests } from "./requests.ts";
import { endedOf, footOf, onlyTerminal, runLines, titleOf, tooLongToRead } from "./text.ts";

const { bot, now, lastMessageAt, isConnected, ask } = defineProps<{ readonly bot: BotView; readonly now: number; readonly lastMessageAt: number; readonly isConnected: boolean; readonly hasTerminal: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openTerminal: []; toField: [] }>();

const shortestLine = 5000;
const about = useId();
const later = (milliseconds: number, run: () => void) => {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
};
const model = createPermissionModel({ requests: permissionRequests(ask, bot.id), now: Date.now, after: later, box: shallowRef });
const open = computed(() => bot.permissions.open);
const reading = computed(() => (model.reading.value?.request === open.value?.request ? model.reading.value : null));
const isTooLong = computed(() => Boolean(reading.value?.content && isTooLongToRead(reading.value.content.command, reading.value.content.folder)));
const only = computed(() => open.value && (isTooLong.value ? tooLongToRead(bot.name) : onlyTerminal(bot.name, open.value)));
const linesBelow = ref(0);
const isReady = ref(false);
const foot = computed(() => open.value && footOf(open.value, { attempt: model.attempt.value, isConnected, isRead: reading.value?.isReadToEnd ?? false, linesBelow: linesBelow.value, isReady: isReady.value, now }));

const footText = computed(() => (reading.value && !reading.value.content ? "" : (foot.value?.text ?? "")));
// Its number changes with each step of the scroll, so a screen reader hears it only on the buttons.
const isToRead = computed(() => isConnected && foot.value?.buttons === "off" && !reading.value?.isReadToEnd);

watch(() => bot.permissions, ({ open: next }) => model.follow(next), { immediate: true });

let cancelReady: () => void = () => {};
watch(
  () => reading.value?.content,
  (content) => {
    cancelReady();
    isReady.value = false;
    // A timer can be a little early, and a press before the time does nothing.
    if (content) cancelReady = later(answersAfter + 20, () => (isReady.value = true));
  },
  { immediate: true },
);

const last = computed(() => bot.permissions.last);
const isCommandShown = ref(false);
const appearedAt = ref(0);
watch(
  () => last.value?.request,
  () => {
    isCommandShown.value = false;
    appearedAt.value = Date.now();
  },
);
const isLastShown = computed(() => last.value !== null && (isCommandShown.value || last.value.closedAtMilliseconds >= lastMessageAt || now - appearedAt.value < shortestLine));
const ended = computed(() => (last.value && isLastShown.value ? endedOf(last.value, { attempt: model.attempt.value, watched: model.watched.value, hasNext: open.value !== null, now }) : null));
// The command of an answered request stays only while its line does.
const answered = computed(() => (!open.value && model.reading.value?.request === last.value?.request ? (model.reading.value?.content ?? null) : null));
watch(isLastShown, (isShown) => !isShown && model.forget());

const root = useTemplateRef("root");
const title = useTemplateRef("title");
let isEnterDown = false;

// A held Enter would go on in the message field, and send what is written there.
function toField(): void {
  if (!isEnterDown) return emit("toField");
  document.addEventListener("keyup", () => {
    isEnterDown = false;
    if (document.activeElement === document.body) emit("toField");
  }, { once: true });
}

function press(event: KeyboardEvent): void {
  if (event.key !== "Enter") return;
  if (event.repeat) return event.preventDefault();
  isEnterDown = true;
}

function answer(request: string, decision: PermissionDecision): void {
  const before = model.attempt.value;
  void model.answer(request, decision);
  if (model.attempt.value !== before) toField();
}

// What had the focus can leave with its request.
watch([() => open.value?.request, isLastShown], async () => {
  if (!root.value?.contains(document.activeElement)) return;
  await nextTick();
  if (document.activeElement === document.body) toField();
}, { flush: "pre" });

onActivated(model.wake);
onDeactivated(model.rest);

const letGo = (event: KeyboardEvent) => event.key === "Enter" && (isEnterDown = false);
document.addEventListener("keyup", letGo);
onUnmounted(() => {
  document.removeEventListener("keyup", letGo);
  cancelReady();
  model.stop();
});

defineExpose({ focus: () => title.value?.focus() });
</script>

<template>
  <div ref="root" class="permissions">
    <p class="hidden" role="status">{{ open ? (only?.title ?? titleOf(bot.name)) : "" }}</p>
    <div v-if="ended" class="permissionEnd">
      <Icon v-if="ended.mark === 'check' || ended.mark === 'cross'" :name="ended.mark === 'check' ? 'check' : 'close'" />
      <p role="status" :class="{ problem: ended.mark === 'warning' }">{{ ended.text }}</p>
      <button v-if="answered" type="button" class="small" :aria-expanded="isCommandShown" @click="isCommandShown = !isCommandShown">{{ isCommandShown ? "Hide" : "Show" }}</button>
      <button v-if="ended.hasTerminal && hasTerminal" type="button" class="small" @click="emit('openTerminal')">Terminal</button>
    </div>
    <div v-if="answered && isCommandShown" class="permission">
      <p :id="about" class="aside">In <CommandLine :pieces="shownPath(answered.folder)" /></p>
      <WholeCommand :command="answered.command" :about="about" />
    </div>
    <section v-if="open" :key="open.request" class="permission" :aria-labelledby="`${about}-title`">
      <div class="asked">
        <h2 :id="`${about}-title`" ref="title" tabindex="-1">{{ only?.title ?? titleOf(bot.name) }}</h2>
        <span class="aside quiet">{{ elapsedText(now - open.askedAtMilliseconds) }}</span>
      </div>
      <template v-if="only">
        <p class="aside">{{ only.text }}</p>
        <div v-if="hasTerminal" class="answers"><button type="button" class="main toTerminal alone" @click="emit('openTerminal')">Open the terminal</button></div>
      </template>
      <template v-else>
        <template v-if="reading?.content">
          <div :id="about">
            <p class="aside">In <CommandLine :pieces="shownPath(reading.content.folder)" /></p>
            <p v-for="line in runLines(reading.content)" :key="line.text" class="aside" :class="{ strong: line.kind !== 'plain', problem: line.kind === 'warning' }">{{ line.text }}</p>
          </div>
          <WholeCommand :command="reading.content.command" :about="about" @read="model.readToEnd(open.request)" @below="(lines) => (linesBelow = lines)" />
          <p v-if="reading.content.description" class="aside quiet">{{ bot.name }} says: “<bdi>{{ reading.content.description.length > 200 ? `${reading.content.description.slice(0, 200)}…` : reading.content.description }}</bdi>”</p>
        </template>
        <p v-else-if="reading?.problem" class="aside problem" role="alert">{{ reading.problem }}</p>
        <p v-else-if="reading" class="aside quiet">Reading the command…</p>
        <div class="answers">
          <button v-if="hasTerminal" type="button" class="toTerminal" @click="emit('openTerminal')">Terminal</button>
          <p :id="`${about}-why`" class="why" :class="{ problem: footText && foot?.isWarning }"><span v-if="isToRead">{{ footText }}</span><span role="status">{{ isToRead ? "" : footText }}</span></p>
          <button v-if="reading?.problem" type="button" @click="model.readAgain()">Try again</button>
          <template v-else-if="foot?.buttons && reading?.content">
            <button type="button" class="decision" :disabled="foot.buttons === 'off'" :aria-describedby="`${about}-why`" @keydown="press" @click="answer(open.request, 'deny')">Deny</button>
            <button type="button" class="decision" :disabled="foot.buttons === 'off'" :aria-describedby="`${about}-why`" @keydown="press" @click="answer(open.request, 'allow')">Allow once</button>
          </template>
        </div>
      </template>
    </section>
  </div>
</template>
