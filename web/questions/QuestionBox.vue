<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, useId, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import { elapsedText } from "../agents/rows.ts";
import { cssColorOf } from "../bots/colors.ts";
import { useLook } from "../bots/looks.ts";
import Icon from "../Icon.vue";
import { ofClosing } from "../motion/arrivals.ts";
import { inPlace } from "../motion/mover.ts";
import { isByHand, mover, wayOf } from "../motion/page.ts";
import type { Closing } from "../motion/useArrivals.ts";
import CameBack from "../CameBack.vue";
import UnsentText from "../UnsentText.vue";
import AnsweredBox from "./AnsweredBox.vue";
import AskedText from "./AskedText.vue";
import { chosen, emptyChoice, isAnswered, isSentAtOnce, letterOf, optionOf, saidIn, withField, written } from "./choices.ts";
import { useQuestions } from "./models.ts";
import { counts } from "./presses.ts";
import { changedText, fromBeforeText, footOf, hiddenText, howToAnswer, isTooLong, justAnswered, noticeOf, tooLongText } from "./text.ts";

// "answeredAt" is the time of the last answer that the conversation shows, and "lastMessageAt" the one of its last message.
const { bot, now, isConnected, isAlone, answeredAt, lastMessageAt, closing } = defineProps<{ readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly hasTerminal: boolean; readonly isAlone?: boolean; readonly answeredAt: number; readonly lastMessageAt: number; readonly closing?: Closing }>();
const emit = defineEmits<{ openTerminal: []; toField: []; toMessage: [text: string]; shown: [isNew: boolean] }>();

const shortestNotice = 5000;
const id = useId();
const look = useLook(() => bot.id);
const model = useQuestions().of(bot.id);
const open = computed(() => bot.questions.open);
const reading = computed(() => (model.reading.value?.request === open.value?.request ? model.reading.value : null));
const content = computed(() => reading.value?.content ?? null);
const problem = computed(() => reading.value?.problem ?? (content.value && isTooLong(content.value.parts) ? tooLongText : null));
const parts = computed(() => content.value?.parts ?? []);
const draft = computed(() => model.draft.value);
const isLastStep = computed(() => parts.value.length > 1 && draft.value.at === parts.value.length);
const part = computed(() => parts.value[draft.value.at] ?? null);
const choice = computed(() => draft.value.choices[draft.value.at] ?? emptyChoice);
const foot = computed(() => open.value && footOf(open.value, { attempt: model.attempt.value, isConnected, now }));
const isLocked = computed(() => foot.value?.isLocked !== false);
const hidden = computed(() => (part.value ? hiddenText(part.value) : ""));
const canSend = computed(() => draft.value.choices.every(isAnswered));
const go = computed(() => {
  if (isLastStep.value) return { text: "Send answers", isReady: canSend.value };
  if (!part.value) return null;
  const isOnly = parts.value.length === 1;
  const isNeeded = part.value.acceptsSeveral || choice.value.text !== null || (!isOnly && isAnswered(choice.value));
  return isNeeded ? { text: isOnly ? "Send answer" : "Next", isReady: isAnswered(choice.value) } : null;
});

const ended = computed(() => model.ended.value);
const past = computed(() => {
  const answered = ended.value && justAnswered(ended.value, bot.questions.last, now);
  return answered && ended.value && answeredAt < ended.value.askedAtMilliseconds ? answered : null;
});
const notice = computed(() => {
  if (!ended.value) return null;
  const shown = noticeOf(ended.value, { last: bot.questions.last, hasNext: open.value !== null, now });
  const isOld = lastMessageAt > ended.value.atMilliseconds && now - ended.value.atMilliseconds > shortestNotice;
  return isOld && !shown?.unsent ? null : shown;
});
const unsentBefore = computed(() => (isAlone ? [] : model.fromBefore.value.filter(({ request }) => request !== open.value?.request || content.value !== null)));
const announced = computed(() => (!isAlone && open.value && parts.value[0] && !problem.value ? `${bot.name} asks: ${parts.value[0].question}` : ""));

const root = useTemplateRef("root");
const title = useTemplateRef("title");
const field = useTemplateRef("field");
const focusTitle = () => title.value?.focus({ preventScroll: true });
let shownAt = Date.now();
let partAt = 0;
let isEnterDown = false;
let isLeaving = false;
let release: ReturnType<typeof setTimeout> | undefined;
let wasByHand = false;

const appears = () => (shownAt = Date.now());
onMounted(() => {
  appears();
  if (content.value) emit("shown", true);
});
onActivated(appears);
watch(content, (next) => {
  appears();
  if (next) emit("shown", true);
}, { flush: "post" });

async function showPart(move: () => void): Promise<void> {
  const before = draft.value.at;
  move();
  if (draft.value.at === before) return;
  partAt = Date.now();
  await nextTick();
  emit("shown", false);
  focusTitle();
}

// A held Enter would go on in the message field, and send what is written there.
function toField(): void {
  if (!isEnterDown) return emit("toField");
  isLeaving = true;
}

function letGoOfEnter(): void {
  clearTimeout(release);
  isEnterDown = false;
  if (!isLeaving) return;
  isLeaving = false;
  if (document.activeElement === document.body || root.value?.contains(document.activeElement)) emit("toField");
}

let pressedAt = { x: 0, y: 0 };
let firstClickAt = 0;
function noteClick({ detail }: MouseEvent): void {
  if (detail < 2) firstClickAt = Date.now();
}

function isPress({ detail, clientX, clientY, currentTarget }: MouseEvent): boolean {
  const selection = document.getSelection();
  const hasSelection = Boolean(selection && !selection.isCollapsed && currentTarget instanceof Node && selection.containsNode(currentTarget, true));
  return counts({ shownAt, partAt, now: Date.now(), firstClickAt, clicks: detail, moved: Math.hypot(clientX - pressedAt.x, clientY - pressedAt.y), hasSelection });
}

function send(request: string): void {
  if (isLocked.value) return;
  const before = model.attempt.value;
  wasByHand = isByHand();
  void model.send(request);
  if (model.attempt.value !== before) toField();
}

function choose(event: MouseEvent, request: string, option: number): void {
  if (!part.value || isLocked.value || !isPress(event)) return;
  const { acceptsSeveral } = part.value;
  model.change(request, draft.value.at, (before, asked) => chosen(before, option, asked));
  if (isSentAtOnce(parts.value)) return send(request);
  if (!acceptsSeveral) void showPart(() => model.goOn(request));
}

async function openField(event: MouseEvent, request: string): Promise<void> {
  if (isLocked.value || !isPress(event)) return;
  model.change(request, draft.value.at, withField);
  await nextTick();
  field.value?.focus();
}

function goOn(request: string): void {
  if (isLocked.value || !go.value?.isReady) return;
  if (parts.value.length === 1 || isLastStep.value) return send(request);
  void showPart(() => model.goOn(request));
}

const write = (request: string, event: Event) => model.change(request, draft.value.at, (before) => written(before, (event.target as HTMLTextAreaElement).value));

function pressInField(event: KeyboardEvent, request: string): void {
  if (event.key === "Enter") isEnterDown = true;
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat && Date.now() - shownAt >= 500) goOn(request);
}

function press(event: KeyboardEvent): void {
  const { key, repeat, target, metaKey, ctrlKey, altKey } = event;
  if (key === "Enter") isEnterDown = true;
  if (target === field.value || metaKey || ctrlKey || altKey) return;
  if (repeat && (key === "Enter" || key === " ")) return event.preventDefault();
  const rows = [...(root.value?.querySelectorAll<HTMLElement>(".option") ?? [])];
  const at = rows.indexOf(target as HTMLElement);
  const step = { ArrowDown: at + 1, ArrowUp: at - 1 }[key];
  const next = rows[step ?? optionOf(key)];
  if (step === undefined && !next) return;
  event.preventDefault();
  next?.focus();
}

// With Command down, macOS never says that Enter went up. After Command goes up, an Enter that is still down repeats.
const longestRepeat = 600;
function keyUp({ key }: KeyboardEvent): void {
  if (key === "Enter") letGoOfEnter();
  else if (isEnterDown && (key === "Meta" || key === "Control")) {
    clearTimeout(release);
    release = setTimeout(letGoOfEnter, longestRepeat);
  }
}
const keyRepeats = ({ key, repeat }: KeyboardEvent) => key === "Enter" && repeat && clearTimeout(release);
document.addEventListener("keyup", keyUp);
document.addEventListener("keydown", keyRepeats, { capture: true });
onUnmounted(() => {
  clearTimeout(release);
  document.removeEventListener("keyup", keyUp);
  document.removeEventListener("keydown", keyRepeats, { capture: true });
});

const topsOf = (selector: string) => [...(root.value?.querySelectorAll<HTMLElement>(selector) ?? [])].map((element) => ({ element, top: element.getBoundingClientRect().top }));

// The title and what was chosen go to their new places, while the rest of the box is already gone.
watch(() => (past.value ? ended.value?.request : null), async (next) => {
  if (!next || !closing) return;
  const way = wayOf(wasByHand);
  const from = { box: topsOf(".questionBox")[0]?.top, lines: isLastStep.value ? [] : topsOf(".questionBox h2, .option.isChosen, .option.isWritten") };
  await nextTick();
  const box = topsOf(".answeredBox")[0];
  if (!box || from.box === undefined) return;
  if (!closing(from.box, box.element, way)) return;
  topsOf(".answeredBox .was, .answeredBox .is").forEach(({ element }, index) => {
    const line = from.lines[index];
    if (!line) return;
    const own = element.getBoundingClientRect().top;
    const piece = mover.piece();
    piece.showIn(element);
    piece.goFrom({ down: line.top - own });
    piece.move({ to: inPlace, seconds: ofClosing, ended: () => {} });
  });
}, { flush: "pre" });

// What had the focus can leave with its question.
watch(() => open.value?.request, async () => {
  if (!root.value?.contains(document.activeElement)) return;
  await nextTick();
  if (document.activeElement === document.body) toField();
}, { flush: "pre" });

function discardText(request: string): void {
  model.change(request, draft.value.at, ({ options }) => ({ options, text: null }));
  focusTitle();
}

function discardBefore(request: string): void {
  model.discardBefore(request);
  toField();
}

function discard(): void {
  model.forget();
  toField();
}

function putInMessage(text: string): void {
  model.forget();
  emit("toMessage", text);
}

defineExpose({ focus: focusTitle });
</script>

<template>
  <div ref="root" class="questions" :style="{ '--bot': cssColorOf(look.color) }" @keydown="press" @pointerdown="pressedAt = { x: $event.clientX, y: $event.clientY }" @click.capture="noteClick">
    <p v-if="!isAlone" class="hidden" role="status">{{ announced }}</p>
    <div v-if="notice" class="questionNotice">
      <div class="permissionEnd">
        <p class="problem" role="status">{{ notice.text }}</p>
        <button v-if="notice.hasTerminal && hasTerminal" type="button" class="small" @click="emit('openTerminal')">Terminal</button>
      </div>
      <div v-if="notice.unsent" class="unsent">
        <p class="text">{{ notice.unsent }}</p>
        <div>
          <button type="button" class="small" @click="putInMessage(notice.unsent)">Put it in the message</button>
          <button type="button" class="small" @click="discard">Discard</button>
        </div>
      </div>
    </div>
    <UnsentText v-for="one in unsentBefore" :key="one.request" :title="fromBeforeText(bot.name, one, bot.questions.last)" :text="one.text" @discard="discardBefore(one.request)" />
    <AnsweredBox v-if="past && !(isAlone && open)" :past="past" />
    <section v-if="open && problem" class="permission questionBox" :aria-labelledby="`${id}-title`">
      <div class="asked"><h2 :id="`${id}-title`" ref="title" tabindex="-1">{{ bot.name }} asks you something</h2></div>
      <p class="aside" :class="{ problem: reading?.problem }">{{ problem }}</p>
      <div class="answers">
        <button v-if="reading?.problem" type="button" @click="model.readAgain()">Try again</button>
        <button v-if="hasTerminal" type="button" class="main toTerminal alone" @click="emit('openTerminal')">Open the terminal</button>
      </div>
    </section>
    <section v-else-if="open && content" :key="open.request" class="questionBox" :aria-labelledby="`${id}-title`">
      <p v-if="model.wasChanged.value" class="aside problem" role="alert">{{ changedText }}</p>
      <div v-if="parts.length > 1" class="partNames" role="group" aria-label="Parts of the question">
        <button v-for="(one, index) in parts" :key="index" type="button" :aria-current="index === draft.at ? 'step' : undefined" @click="isPress($event) && showPart(() => model.goTo(open!.request, index))"><Icon v-if="isAnswered(draft.choices[index] ?? emptyChoice)" name="check" /><AskedText :text="one.header" /><span v-if="isAnswered(draft.choices[index] ?? emptyChoice)" class="hidden">, answered</span></button>
        <button type="button" :aria-current="isLastStep ? 'step' : undefined" :disabled="!canSend" @click="isPress($event) && showPart(() => model.goTo(open!.request, parts.length))">Send</button>
      </div>
      <div class="asked">
        <h2 :id="`${id}-title`" ref="title" tabindex="-1"><template v-if="isLastStep">Send these answers?</template><AskedText v-else-if="part" :text="part.question" /></h2>
        <span v-if="!isLastStep && !isAlone" class="aside quiet">{{ elapsedText(now - open.askedAtMilliseconds) }}</span>
      </div>
      <ul v-if="isLastStep" class="answerList">
        <li v-for="(one, index) in parts" :key="index">
          <button type="button" title="Change it" :disabled="isLocked" @click="isPress($event) && showPart(() => model.goTo(open!.request, index))"><small><AskedText :text="one.question" /></small> <span v-for="(said, at) in saidIn(one, draft.choices[index] ?? emptyChoice)" :key="at" class="said"><AskedText :text="said" /></span></button>
        </li>
      </ul>
      <template v-else-if="part">
        <p class="aside quiet">{{ howToAnswer(part, parts.length === 1) }}</p>
        <ul class="options" :class="{ ofSeveral: part.acceptsSeveral }">
          <li v-for="(option, index) in part.options" :key="`${draft.at} ${index}`">
            <button type="button" class="option" :class="{ isChosen: choice.options.includes(index), isOne: !part.acceptsSeveral }" :role="part.acceptsSeveral ? 'checkbox' : undefined" :aria-checked="part.acceptsSeveral ? choice.options.includes(index) : undefined" :aria-pressed="part.acceptsSeveral || parts.length === 1 ? undefined : choice.options.includes(index)" :aria-labelledby="`${id}-${index}`" :aria-describedby="option.description ? `${id}-${index}-about` : undefined" :disabled="isLocked" @click="choose($event, open.request, index)">
              <span class="optionKey" aria-hidden="true"><Icon v-if="part.acceptsSeveral && choice.options.includes(index)" name="check" /><template v-else-if="!part.acceptsSeveral">{{ letterOf(index) }}</template></span>
              <span :id="`${id}-${index}`"><AskedText :text="option.label" /></span>
              <small v-if="option.description" :id="`${id}-${index}-about`"><AskedText :text="option.description" /></small>
            </button>
          </li>
          <li :key="`${draft.at} other`">
            <button type="button" class="option" :class="{ isWritten: choice.text?.trim() }" :aria-expanded="choice.text !== null" :disabled="isLocked" @click="openField($event, open.request)"><span class="optionKey"><Icon name="write" /></span><span>Another answer</span></button>
            <div v-if="choice.text !== null" class="otherAnswer"><textarea ref="field" :value="choice.text" :readonly="isLocked" rows="2" aria-label="Another answer" @input="write(open.request, $event)" @keydown="pressInField($event, open.request)"></textarea><CameBack v-if="choice.text?.trim() && model.cameBackAt.value !== null" :at="model.cameBackAt.value" :now="now" is-answer :can-discard="!isLocked" @discard="discardText(open.request)" /></div>
          </li>
        </ul>
        <p v-if="hidden" class="aside problem">{{ hidden }}</p>
      </template>
      <div class="answers">
        <button v-if="hasTerminal" type="button" class="toTerminal" @click="emit('openTerminal')">Terminal</button>
        <p class="why" :class="{ problem: foot?.isWarning }"><span role="status">{{ foot?.text }}</span></p>
        <button v-if="go" type="button" class="main" :disabled="isLocked || !go.isReady" @click="isPress($event) && goOn(open.request)">{{ go.text }}</button>
      </div>
    </section>
  </div>
</template>
