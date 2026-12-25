<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch, watchEffect } from "vue";
import type { Look } from "../bots/choice.ts";
import { cssColorOf } from "../bots/colors.ts";
import { drawings } from "../bots/drawings.ts";
import { useLook } from "../bots/looks.ts";
import { type Face, type Pose, stillPose } from "../bots/motion.ts";
import { type Painted, takePicture } from "../bots/pictures.ts";
import { follow, isPageStill, theme, watchSeen } from "../bots/stage.ts";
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
const root = useTemplateRef("root");
const figure = useTemplateRef("figure");
const body = useTemplateRef("body");
const hat = useTemplateRef("hat");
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

function draw(canvas: HTMLCanvasElement | null, picture: OffscreenCanvas): void {
  const pen = canvas?.getContext("2d");
  if (!canvas || !pen) return;
  const pixels = Math.min(picture.width, Math.ceil(size * 1.05 * window.devicePixelRatio));
  canvas.width = pixels;
  canvas.height = pixels;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(picture, 0, 0, pixels, pixels);
}
watch([painted, body, hat, () => size], () => {
  if (!painted.value) return;
  draw(body.value, painted.value.body);
  draw(hat.value, painted.value.hat);
}, { flush: "post" });

// The movement never paints: it moves the parts that are ready.
function take({ x, y, blinks }: Pose): void {
  const [across, down] = drawing.value.look;
  const unit = size / 64;
  if (eyes.value) eyes.value.style.transform = x || y ? `translate(${(x * across * unit).toFixed(2)}px, ${(y * down * unit).toFixed(2)}px)` : "";
  if (hat.value) hat.value.style.transform = face === "thinks" ? `translateY(${(-1.5 * unit).toFixed(2)}px) rotate(${(x * 1.3).toFixed(2)}deg)` : "";
  if (figure.value) figure.value.style.transform = face === "works" ? `rotate(${(x * 0.25).toFixed(2)}deg)` : "";
  if (!blinks) return;
  for (const lid of eyes.value?.querySelectorAll(".lid") ?? []) lid.animate([{ transform: "scaleY(1)" }, { transform: "scaleY(0.1)", offset: 0.4 }, { transform: "scaleY(1)" }], { duration: 270, easing: "ease-out" });
}
const jump = () => void hat.value?.animate([{ translate: "0 0" }, { translate: "0 -4px" }, { translate: "0 0" }], { duration: jumpMilliseconds, easing: "ease-out" });
const hop = () => void figure.value?.animate([{ transform: "translateY(0) scaleY(1)" }, { transform: "translateY(1px) scaleY(0.94)", offset: 0.25 }, { transform: "translateY(-5px) scaleY(1.02)", offset: 0.55 }, { transform: "translateY(0) scaleY(1)" }], { duration: hopMilliseconds, easing: "ease-out" });

watch(() => [bot, face, isMoving.value, drawing.value, size, hat.value] as const, (_, __, onCleanup) => {
  if (!isLive) return;
  if (isMoving.value) onCleanup(follow(bot, face, { pose: take, jump }));
  else take(stillPose(face));
}, { immediate: true, flush: "post" });
// The picture above the conversation passes from one bot to another. Only an answer of the same bot makes it hop.
watch(() => [bot, face] as const, ([next, nextFace], [before, faceBefore]) => {
  if (next === before && nextFace === "done" && faceBefore !== "unknown" && isMoving.value) hop();
}, { flush: "post" });
onUnmounted(() => figure.value?.getAnimations({ subtree: true }).forEach((animation) => animation.cancel()));

const middle = computed(() => {
  const { left, right, radius } = drawing.value.eyes;
  const half = (right[0] - left[0]) / 2;
  return { x: (left[0] + right[0]) / 2, y: (left[1] + right[1]) / 2, at: [left[0], right[0]], radius, reach: Math.min(radius * 1.25, half * 0.72) };
});
</script>

<template>
  <span ref="root" class="picture" :class="[`is-${face}`, { isStraight: !isLive, isMoving, isBig: size >= fromBigMarks, hasFailed }]" :style="{ '--size': `${size}px`, '--bot': cssColorOf(shown.color) }" aria-hidden="true">
    <svg v-if="!painted" class="plain" viewBox="0 0 64 64"><circle cx="32" cy="36" r="22" /><template v-if="hasFailed"><ellipse cx="24" cy="36" rx="3.6" ry="5" /><ellipse cx="40" cy="36" rx="3.6" ry="5" /></template></svg>
    <span v-else ref="figure" class="figure">
      <canvas ref="body" />
      <svg ref="eyes" class="eyes" viewBox="0 0 64 64" :style="{ '--eyes-x': `${(middle.x / 64) * 100}%`, '--eyes-y': `${(middle.y / 64) * 100}%` }">
        <radialGradient :id="gradient" cx=".4" cy=".3" r=".8"><stop offset="0" stop-color="#34343a" /><stop offset=".6" stop-color="#0e0e10" /><stop offset="1" /></radialGradient>
        <template v-if="face === 'problem' || face === 'off'"><path v-for="x in middle.at" :key="x" :d="`M${x - middle.reach} ${middle.y}h${2 * middle.reach}`" /></template>
        <template v-else-if="face === 'done'"><path v-for="x in middle.at" :key="x" :d="`M${x - middle.reach} ${middle.y + middle.reach * 0.5}q${middle.reach} ${-middle.reach * 1.7} ${2 * middle.reach} 0`" /></template>
        <g v-for="x in middle.at" v-else :key="x" class="lid">
          <ellipse :cx="x" :cy="middle.y" :rx="middle.radius" :ry="middle.radius * 1.35" :fill="`url(#${gradient})`" />
          <ellipse class="shine" :cx="x - middle.radius * 0.32" :cy="middle.y - middle.radius * 0.62" :rx="middle.radius * 0.27" :ry="middle.radius * 0.34" />
        </g>
      </svg>
      <canvas ref="hat" class="hat" />
    </span>
    <span v-if="mark" class="mark" :class="mark"><Icon v-if="mark === 'new'" name="check" /><template v-else>{{ mark === "asks" ? "?" : "!" }}</template></span>
  </span>
</template>
