<script setup lang="ts">
import { useId } from "vue";
import { botClasses, botColors } from "../../contract/team.ts";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import type { Choice, Look } from "./choice.ts";
import { cssColorOf, shades } from "./colors.ts";
import { drawings } from "./drawings.ts";

defineProps<{ readonly bot: number; readonly look: Look; readonly isLocked: boolean }>();
const emit = defineEmits<{ choose: [choice: Choice] }>();

const id = useId();
</script>

<template>
  <details class="lookChoice">
    <summary>Change class and color</summary>
    <!-- A click counts also on the one that is marked. The browser sends one for the arrows too. -->
    <fieldset :disabled="isLocked">
      <legend>Class</legend>
      <div class="classes">
        <label v-for="one in botClasses" :key="one">
          <input type="radio" :name="`${id} class`" :value="one" :checked="one === look.class" @click="emit('choose', { class: one })" />
          <BotPicture :bot="bot" :size="52" :look="{ class: one, color: look.color }" />{{ drawings[one].name }}
        </label>
      </div>
    </fieldset>
    <fieldset :disabled="isLocked">
      <legend>Color</legend>
      <div class="colors">
        <label v-for="one in botColors" :key="one" :title="shades[one].name" :style="{ '--bot': cssColorOf(one) }">
          <input type="radio" :name="`${id} color`" :value="one" :aria-label="shades[one].name" :checked="one === look.color" @click="emit('choose', { color: one })" /><Icon v-if="one === look.color" name="check" />
        </label>
      </div>
    </fieldset>
    <slot />
  </details>
</template>
