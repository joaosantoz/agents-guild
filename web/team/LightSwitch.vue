<script setup lang="ts">
import { changeLight, isLit } from "../list/useWorkLight.ts";
</script>

<template>
  <label class="check lightSwitch"><input type="checkbox" role="switch" :checked="isLit" @change="changeLight(($event.target as HTMLInputElement).checked)" />Light up who is working</label>
</template>
