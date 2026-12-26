<script setup lang="ts">
import { onUnmounted, shallowRef, watch } from "vue";
import type { AttachedSpace } from "../../contract/attached-files.ts";
import type { Ask } from "../connection.ts";
import { useSentImages } from "./provided.ts";
import { countIn, type SpaceOwner, spaceOf, spaceText, stayText } from "./space.ts";

const { owner, name, ask } = defineProps<{ readonly owner: SpaceOwner; readonly name: string; readonly ask: Ask }>();

const { deleted, unseenFiles } = useSentImages();
const space = shallowRef<AttachedSpace | null>(null);
let asked = 0;

async function read(): Promise<void> {
  asked += 1;
  const own = asked;
  const answer = await spaceOf(ask, owner);
  if (own === asked && answer) space.value = answer;
}
watch([deleted, unseenFiles], read, { immediate: true });
onUnmounted(() => (asked += 1));
</script>

<template>
  <template v-if="space && countIn(space)">
    <h3>Files and images</h3>
    <div class="part">
      <p>{{ spaceText(space) }}</p>
      <p class="details">{{ stayText(countIn(space), name) }}</p>
    </div>
  </template>
</template>
