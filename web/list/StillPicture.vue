<script setup lang="ts">
import { onUnmounted, shallowRef, useTemplateRef, watch } from "vue";
import { cssColorOf } from "../bots/colors.ts";
import { useLook } from "../bots/looks.ts";
import { type Painted, takePicture } from "../bots/pictures.ts";
import { theme } from "../bots/stage.ts";
import { stillOf } from "../bots/still.ts";

// For where a bot is only shown, many times on a page: the same as BotPicture at rest, in one canvas.
const { bot, size } = defineProps<{ readonly bot: number; readonly size: number }>();

const look = useLook(() => bot);
const canvas = useTemplateRef("canvas");
const painted = shallowRef<Painted | null>(null);
const hasFailed = shallowRef(false);
let leave: (() => void) | null = null;

watch([look, theme], ([next, ofTheme]) => {
  const taken = takePicture(next, ofTheme);
  leave?.();
  leave = taken.leave;
  const isLast = () => leave === taken.leave;
  taken.painted.then(
    (ready) => {
      if (!isLast()) return;
      hasFailed.value = false;
      painted.value = ready;
    },
    () => {
      if (!isLast()) return;
      hasFailed.value = true;
      painted.value = null;
    },
  );
}, { immediate: true });
onUnmounted(() => {
  leave?.();
  leave = null;
});

watch([painted, canvas, () => size], ([ready, target]) => {
  const pen = target?.getContext("2d");
  if (!ready || !target || !pen) return;
  const pixels = Math.min(ready.body.width, Math.ceil(size * 1.05 * window.devicePixelRatio));
  target.width = pixels;
  target.height = pixels;
  pen.drawImage(stillOf(ready, look.value, size, pixels), 0, 0);
}, { flush: "post" });
</script>

<template>
  <span class="picture is-awake isStraight" :class="{ hasFailed }" :style="{ '--size': `${size}px`, '--bot': cssColorOf(look.color) }" aria-hidden="true">
    <svg v-if="!painted" class="plain" viewBox="0 0 64 64"><circle cx="32" cy="36" r="22" /><template v-if="hasFailed"><ellipse cx="24" cy="36" rx="3.6" ry="5" /><ellipse cx="40" cy="36" rx="3.6" ry="5" /></template></svg>
    <span v-else class="figure"><canvas ref="canvas" /></span>
  </span>
</template>
