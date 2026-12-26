<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch, watchEffect } from "vue";
import type { InboxView } from "../../contract/inbox.ts";
import type { TeamView } from "../../contract/team.ts";
import type { Place, ShownLine } from "../inbox/lines.ts";
import BotPicture from "../list/BotPicture.vue";
import { useColors } from "../bots/looks.ts";
import type { Away } from "./model.ts";
import { marksFor, nightOf, orderOf, waitingOf } from "./night.ts";

const { away, inbox, lines, team, isShown, now } = defineProps<{ readonly away: Away; readonly inbox: InboxView; readonly lines: readonly ShownLine[]; readonly team: TeamView; readonly isShown: boolean; readonly now: number; readonly canOpen: (place: Place) => boolean }>();
const emit = defineEmits<{ open: [place: Place]; retry: [] }>();

const waiting = computed(() => waitingOf(inbox, lines));
// The rows never change their place under the pointer of who reads them.
const order = shallowRef<readonly number[]>([]);
watch(() => [away.view, isShown, waiting.value] as const, ([view, isHere], previous) => {
  const isAnother = view?.absence?.beganAtMilliseconds !== previous?.[0]?.absence?.beganAtMilliseconds;
  if (view && (isAnother || !isHere || !previous?.[1])) order.value = orderOf(view, waiting.value);
}, { immediate: true });
const night = computed(() => away.view && nightOf(away.view, { team, inbox, waiting: waiting.value, order: order.value, now }));

const opened = ref<number | null>(null);
const showsIdle = ref(false);
watch(() => away.view?.absence?.beganAtMilliseconds, () => ([opened.value, showsIdle.value] = [null, false]));

// The hours are as wide as the bars.
const scale = useTemplateRef("scale");
const width = ref(0);
watchEffect((onCleanup) => {
  if (!scale.value) return;
  const observer = new ResizeObserver(([entry]) => entry && (width.value = entry.contentRect.width));
  observer.observe(scale.value);
  onCleanup(() => observer.disconnect());
}, { flush: "post" });

const colorOf = useColors();
const percent = (part: number): string => `${part * 100}%`;
</script>

<template>
  <section v-if="night" class="night" aria-labelledby="night-title">
    <h3 id="night-title" class="inboxPart">{{ night.title }}</h3>
    <p v-for="text in night.empty" :key="text" class="empty">{{ text }}</p>
    <p v-if="night.unknown" class="empty">{{ night.unknown }}</p>
    <template v-if="night.rows.length">
      <p ref="scale" class="nightHours" aria-hidden="true"><span v-for="(hour, index) in night.hours" :key="index">{{ hour }}</span></p>
      <ul :aria-label="night.title">
        <li v-for="row in night.rows" :key="row.bot">
          <button type="button" class="nightRow" :aria-expanded="opened === row.bot" :style="{ '--bot': colorOf(row.bot) }" @click="opened = opened === row.bot ? null : row.bot">
            <BotPicture :bot="row.bot" :size="28" />
            <span class="name" :title="row.name">{{ row.name }}<span class="hidden">, </span></span>
            <span class="nightBar" aria-hidden="true">
              <span v-for="gap in night.gaps" :key="gap.from" class="gap" :style="{ left: percent(gap.from), width: percent(gap.to - gap.from) }" />
              <span v-for="piece in row.pieces" :key="piece.from" class="piece" :style="{ left: `min(${percent(piece.from)}, 100% - 4px)`, width: percent(piece.to - piece.from) }" />
              <span v-for="mark in marksFor(row.marks, width)" :key="`${mark.kind} ${mark.at}`" class="nightMark" :class="{ isDot: mark.kind === 'ended' }" :style="{ left: percent(mark.at) }">{{ { asks: "?", failed: "!", ended: "" }[mark.kind] }}</span>
            </span>
            <span class="said"><template v-for="(part, index) in row.parts" :key="part.text">{{ index ? " · " : "" }}<strong v-if="part.isStrong">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></span>
          </button>
          <ul v-if="opened === row.bot" class="nightLines" :aria-label="`What ${row.name} did`">
            <li v-for="line in row.lines" :key="line.key">
              <component :is="line.place && canOpen(line.place) ? 'button' : 'div'" :type="line.place && canOpen(line.place) ? 'button' : undefined" class="nightLine" @click="line.place && canOpen(line.place) && emit('open', line.place)">
                <BotPicture :bot="row.bot" :size="28" :mark="line.mark" />
                <span class="words"><span class="title">{{ line.title }}</span><span v-if="line.details" class="details">{{ line.details }}</span></span>
                <span class="when">{{ line.when }}</span>
              </component>
            </li>
          </ul>
        </li>
      </ul>
      <template v-if="night.idle.length">
        <button type="button" class="link idleBots" :aria-expanded="showsIdle" @click="showsIdle = !showsIdle">{{ night.idle.length }} {{ night.idle.length === 1 ? "bot" : "bots" }} didn't work</button>
        <p v-if="showsIdle" class="details">{{ night.idle.join(", ") }}</p>
      </template>
    </template>
  </section>
  <p v-else-if="away.isUnreadable" class="empty">What happened while you were away can't be read now. <button type="button" class="link" @click="emit('retry')">Try again</button></p>
</template>
