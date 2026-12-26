<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch, watchEffect } from "vue";
import type { Look } from "../bots/choice.ts";
import { cssColorOf } from "../bots/colors.ts";
import { drawings } from "../bots/drawings.ts";
import { closedEye, isAsleep } from "../bots/eyes.ts";
import { useLook } from "../bots/looks.ts";
import { blinkAt, blinkOver, type Drawn, drawPlace, glideEasing, glideForEver, glideOver, type Place } from "../bots/loop.ts";
import { type Course, type Face, type Pose, stillPose } from "../bots/motion.ts";
import { type Painted, takePicture } from "../bots/pictures.ts";
import { follow, isPageStill, theme, watchSeen } from "../bots/stage.ts";
import { backMilliseconds, isBusy, toolCourse, tools } from "../bots/tools.ts";
import Icon from "../Icon.vue";
import type { Mark } from "./bot-row.ts";

// A picture that doesn't live is straight and still: the ones of the messages of a room, of who waits and of the choice of a class.
const { bot, size, mark = null, face = "awake", isLive = false, look = null } = defineProps<{ readonly bot: number; readonly size: number; readonly mark?: Mark | null; readonly face?: Face; readonly isLive?: boolean; readonly look?: Look | null }>();

const gradient = useId();
const fromBigMarks = 38;
const hopMilliseconds = 520;
const jumpMilliseconds = 380;

const own = useLook(() => bot);
const shown = computed(() => look ?? own.value);
const drawing = computed(() => drawings[shown.value.class]);
const tool = computed(() => tools[shown.value.class]);
// Only a picture that lives has its tool apart.
const heldTool = computed(() => (isLive && tool.value.part === "body" ? tool.value : null));
const root = useTemplateRef("root");
const figure = useTemplateRef("figure");
const body = useTemplateRef("body");
const hat = useTemplateRef("hat");
const held = useTemplateRef("held");
const gaze = useTemplateRef("gaze");
const eyes = useTemplateRef("eyes");
const isSeen = ref(false);
const painted = shallowRef<Painted | null>(null);
const hasFailed = ref(false);
const isMoving = computed(() => isLive && isSeen.value && !isPageStill.value);

watchEffect((onCleanup) => root.value && onCleanup(watchSeen(root.value, (isNowSeen) => (isSeen.value = isNowSeen))));

// The painting begins when the bot is on the screen. The one before stays until the new one is ready.
const wasSeen = ref(false);
watch(isSeen, () => (wasSeen.value ||= isSeen.value));
watch(() => [wasSeen.value, shown.value, theme.value] as const, ([isNeeded, next, ofTheme], _, onCleanup) => {
  if (!isNeeded) return;
  const { painted: picture, leave } = takePicture(next, ofTheme);
  let isLast = true;
  onCleanup(() => {
    isLast = false;
    leave();
  });
  picture.then(
    (ready) => {
      if (!isLast) return;
      hasFailed.value = false;
      painted.value = ready;
    },
    () => {
      if (!isLast) return;
      hasFailed.value = true;
      painted.value = null;
    },
  );
}, { immediate: true });

// The picture has 5% more than the 64 units of the drawing. `shape` is what stays of it, or what leaves it.
function cut(pen: CanvasRenderingContext2D, pixels: number, shape: string, stays: boolean): void {
  const unit = pixels / 67.2;
  pen.save();
  pen.setTransform(unit, 0, 0, unit, 1.6 * unit, 1.6 * unit);
  const outline = new Path2D(shape);
  pen.globalCompositeOperation = stays ? "source-over" : "destination-out";
  // One pixel more, so no line shows between the tool in its place and the body.
  pen.lineWidth = 1 / unit;
  if (stays) pen.stroke(outline);
  pen.clip(outline);
  pen.fillRect(-1.6, -1.6, 67.2, 67.2);
  pen.restore();
}

function draw(canvas: HTMLCanvasElement | null, picture: OffscreenCanvas, { stays = null, leaves = null }: { readonly stays?: string | null; readonly leaves?: string | null } = {}): void {
  const pen = canvas?.getContext("2d");
  if (!canvas || !pen) return;
  const pixels = Math.min(picture.width, Math.ceil(size * 1.05 * window.devicePixelRatio));
  canvas.width = pixels;
  canvas.height = pixels;
  pen.imageSmoothingQuality = "high";
  if (stays) {
    cut(pen, pixels, stays, true);
    pen.globalCompositeOperation = "source-in";
  }
  pen.drawImage(picture, 0, 0, pixels, pixels);
  if (leaves) cut(pen, pixels, leaves, false);
}
watch([painted, body, hat, held, heldTool, () => size], () => {
  if (!painted.value) return;
  draw(body.value, painted.value.body, { leaves: heldTool.value?.leaves ?? null });
  if (heldTool.value) draw(held.value, painted.value.body, { stays: heldTool.value.shape });
  draw(hat.value, painted.value.hat);
}, { flush: "post" });

// The movement never paints: it moves the parts that are ready. The browser gets the whole sequence once, and draws it without the page.
let running: readonly Animation[] = [];

const partsNow = () => {
  const [across, down] = drawing.value.look;
  const unit = size / 64;
  const [thinks, works] = [face === "thinks", face === "works"];
  return [
    { element: gaze.value, milliseconds: works ? 280 : 400, isInTurn: true, placeAt: ({ x, y }: Pose): Place => [x * across * unit, y * down * unit, 0] },
    // A hat that works as the tool has its own movement.
    ...(tool.value.part === "hat" ? [] : [{ element: hat.value, milliseconds: 500, isInTurn: thinks, placeAt: ({ x }: Pose): Place => (thinks ? [0, -1.5 * unit, x * 1.3] : [0, 0, 0]) }]),
    { element: figure.value, milliseconds: 600, isInTurn: works, placeAt: ({ x }: Pose): Place => (works ? [0, 0, x * 0.25] : [0, 0, 0]) },
  ];
};

const transformOf = (element: Element | null): string => (element ? getComputedStyle(element).transform : "none");
function placeOf(transform: string): Place {
  const { a, b, e, f } = new DOMMatrixReadOnly(transform);
  return [e, f, (Math.atan2(b, a) * 180) / Math.PI];
}

// The browser moves a part without the page only while one movement at a time changes it. So the turn that repeats begins when the way to it ends.
function play(element: Element, start: Drawn, turn: Drawn, now: number): Animation {
  const first = element.animate(start.keyframes, { duration: start.milliseconds, fill: "forwards" });
  first.startTime = now;
  first.addEventListener("finish", () => {
    // The face can change between the end and this answer.
    if (!running.includes(first)) return;
    const always = element.animate(turn.keyframes, { duration: turn.milliseconds, iterations: Infinity });
    always.startTime = Number(first.startTime) + start.milliseconds;
    first.cancel();
    running = [...running.filter((animation) => animation !== first), always];
  });
  return first;
}
const settle = (element: Element, from: string, milliseconds: number): readonly Animation[] => (new DOMMatrixReadOnly(from).isIdentity ? [] : [element.animate([{ transform: from }, { transform: "none" }], { duration: milliseconds, easing: glideEasing })]);

// A blink that began with the face before goes on until its end.
let blinking: { readonly course: Course | null; readonly since: number | null } | null = null;

function blinkNow(now: number): number | null {
  const lids = running.find(({ effect }) => effect instanceof KeyframeEffect && effect.target === eyes.value);
  if (!blinking || !lids) return null;
  const passed = now - Number(lids.startTime);
  const { course, since } = blinking;
  if (!course || lids.effect?.getTiming().iterations === 1) return blinkAt(course?.start ?? [], since, passed);
  return blinkAt(course.turn, null, passed % blinkOver(course.turn).milliseconds);
}

function blinkFrom(since: number | null, course: Course | null, now: number): readonly Animation[] {
  if (!eyes.value) return [];
  blinking = { course, since };
  if (course) return [play(eyes.value, blinkOver(course.start, since), blinkOver(course.turn), now)];
  if (since === null) return [];
  const { keyframes, milliseconds } = blinkOver([], since);
  const last = eyes.value.animate(keyframes, milliseconds);
  last.startTime = now;
  return [last];
}

// What moves goes on from where it is, also in the middle of another movement.
function move(course: Course | null, now: number): void {
  const parts = partsNow().map((part) => ({ ...part, from: transformOf(part.element) }));
  // Eyes that sleep are closed at once, without the end of a blink.
  const since = isAsleep(face) ? null : blinkNow(now);
  stop();
  running = [
    ...parts.flatMap(({ element, milliseconds, isInTurn, placeAt, from }) => {
      if (!element) return [];
      return course && isInTurn ? play(element, glideOver(course.start, placeOf(from), milliseconds, placeAt), glideForEver(course.turn, milliseconds, placeAt), now) : settle(element, from, milliseconds);
    }),
    ...blinkFrom(since, course, now),
  ];
}

function stop(): void {
  running.forEach((animation) => animation.cancel());
  running = [];
  blinking = null;
  for (const { element } of partsNow()) element?.style.removeProperty("transform");
}

function stand(): void {
  stop();
  const pose = stillPose(face);
  for (const { element, placeAt } of partsNow()) {
    const place = placeAt(pose);
    if (element && place.some(Boolean)) element.style.transform = drawPlace(place);
  }
}

const jump = () => void hat.value?.animate([{ translate: "0 0" }, { translate: "0 -4px" }, { translate: "0 0" }], { duration: jumpMilliseconds, easing: "ease-out" });
const hop = () => void figure.value?.animate([{ translate: "0 0", scale: "1 1" }, { translate: "0 1px", scale: "1 0.94", offset: 0.25 }, { translate: "0 -5px", scale: "1 1.02", offset: 0.55 }, { translate: "0 0", scale: "1 1" }], { duration: hopMilliseconds, easing: "ease-out" });

watch(() => [bot, face, isMoving.value, drawing.value, size, hat.value] as const, (_, __, onCleanup) => {
  if (!isLive) return;
  if (isMoving.value) onCleanup(follow(bot, face, { take: move, rest: (now) => move(null, now), jump }));
  else stand();
}, { immediate: true, flush: "post" });
// The picture above the conversation passes from one bot to another. Only an answer of the same bot makes it hop.
watch(() => [bot, face] as const, ([next, nextFace], [before, faceBefore]) => {
  if (next === before && nextFace === "done" && faceBefore !== "unknown" && isMoving.value) hop();
}, { flush: "post" });
onUnmounted(stop);

// The tool goes on through every step of a turn, also when the bot passes from thinking to working. It goes back to its place when the turn ends, from where it is.
const isToolMoving = computed(() => isMoving.value && isBusy(face));
let moving: Animation | null = null;
function endTool(): void {
  moving?.cancel();
  moving = null;
}
watch(() => [isToolMoving.value, isMoving.value, tool.value, tool.value.part === "hat" ? hat.value : held.value, bot, size] as const, ([isOn, canMove, next, element, ofBot], before) => {
  const isSame = next === before?.[2] && element === before[3] && ofBot === before[4];
  const from = isSame ? transformOf(element) : "none";
  endTool();
  if (!element || !canMove) return;
  if (!isOn) {
    if (!new DOMMatrixReadOnly(from).isIdentity) moving = element.animate([{ transform: from }, { transform: "none" }], { duration: backMilliseconds, easing: "ease-out" });
    return;
  }
  // Another class could have left this hat leaning.
  element.style.removeProperty("transform");
  const now = Number(document.timeline.currentTime ?? 0);
  const { start, turn } = toolCourse(next, ofBot, size, from, now);
  const first = element.animate(start.keyframes, { duration: start.milliseconds, fill: "forwards" });
  first.startTime = now;
  moving = first;
  first.addEventListener("finish", () => {
    if (moving !== first) return;
    moving = element.animate(turn.keyframes, { duration: turn.milliseconds, iterations: Infinity });
    moving.startTime = now + start.milliseconds;
    first.cancel();
  });
}, { immediate: true, flush: "post" });
onUnmounted(endTool);

const middle = computed(() => {
  const { left, right, radius } = drawing.value.eyes;
  const half = (right[0] - left[0]) / 2;
  return { x: (left[0] + right[0]) / 2, y: (left[1] + right[1]) / 2, at: [left[0], right[0]], radius, reach: Math.min(radius * 1.25, half * 0.72) };
});
const closed = computed(() => middle.value.at.flatMap((x) => closedEye(face, x, middle.value.y, middle.value.reach) ?? []));
</script>

<template>
  <span ref="root" class="picture" :class="[`is-${face}`, { isStraight: !isLive, isMoving, isBig: size >= fromBigMarks, hasFailed }]" :style="{ '--size': `${size}px`, '--bot': cssColorOf(shown.color) }" aria-hidden="true">
    <svg v-if="!painted" class="plain" viewBox="0 0 64 64"><circle cx="32" cy="36" r="22" /><template v-if="hasFailed"><ellipse cx="24" cy="36" rx="3.6" ry="5" /><ellipse cx="40" cy="36" rx="3.6" ry="5" /></template></svg>
    <span v-else ref="figure" class="figure">
      <canvas ref="body" />
      <canvas v-if="heldTool && !heldTool.isOverHat" ref="held" class="tool" />
      <span ref="gaze" class="gaze"><svg ref="eyes" class="eyes" viewBox="0 0 64 64" :style="{ '--eyes-x': `${(middle.x / 64) * 100}%`, '--eyes-y': `${(middle.y / 64) * 100}%` }">
        <radialGradient :id="gradient" cx=".4" cy=".3" r=".8"><stop offset="0" stop-color="#34343a" /><stop offset=".6" stop-color="#0e0e10" /><stop offset="1" /></radialGradient>
        <template v-if="closed.length"><path v-for="line in closed" :key="line" :d="line" /></template>
        <g v-for="x in middle.at" v-else :key="x" class="lid">
          <ellipse :cx="x" :cy="middle.y" :rx="middle.radius" :ry="middle.radius * 1.35" :fill="`url(#${gradient})`" />
          <ellipse class="shine" :cx="x - middle.radius * 0.32" :cy="middle.y - middle.radius * 0.62" :rx="middle.radius * 0.27" :ry="middle.radius * 0.34" />
        </g>
      </svg></span>
      <canvas ref="hat" class="hat" />
      <canvas v-if="heldTool?.isOverHat" ref="held" class="tool" />
    </span>
    <span v-if="mark" class="mark" :class="mark"><Icon v-if="mark === 'new'" name="check" /><template v-else>{{ mark === "asks" ? "?" : "!" }}</template></span>
  </span>
</template>
