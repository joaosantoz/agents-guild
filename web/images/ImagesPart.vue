<script setup lang="ts">
import { onUnmounted, shallowRef, watch } from "vue";
import type { ImagesSpace } from "../../contract/images.ts";
import type { Ask } from "../connection.ts";
import { useSentImages } from "./provided.ts";
import { type SpaceOwner, spaceOf, spaceText } from "./space.ts";

const { owner, name, ask } = defineProps<{ readonly owner: SpaceOwner; readonly name: string; readonly ask: Ask }>();

const { deleted } = useSentImages();
const space = shallowRef<ImagesSpace | null>(null);
let asked = 0;

async function read(): Promise<void> {
  asked += 1;
  const own = asked;
  const answer = await spaceOf(ask, owner);
  if (own === asked && answer) space.value = answer;
}
watch(deleted, read, { immediate: true });
onUnmounted(() => (asked += 1));
</script>

<template>
  <template v-if="space?.images">
    <h3>Images</h3>
    <div class="part">
      <p>{{ spaceText(space) }}</p>
      <p class="details">They stay on this computer until you delete them, or remove {{ name }}. The daily copy doesn't have them.</p>
    </div>
  </template>
</template>
