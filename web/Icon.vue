<script setup lang="ts">
const paths = {
  board: "M5 5h3v14H5zM10.5 5h3v9h-3zM16 5h3v5h-3z",
  check: "M5 13l4.5 4.5L19 7",
  back: "M19 12H5M11 6l-6 6 6 6",
  close: "M7 7l10 10M17 7L7 17",
  down: "M6 9l6 6 6-6",
  forward: "M9 5l7 7-7 7",
  attach: "M19 11.5l-7.3 7.3a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3.1 3.1 0 0 1 4.4 4.4l-7.8 7.8a1.5 1.5 0 0 1-2.2-2.2l7.1-7.1",
  image: "M5 5h14v14H5zM5 16l4-4 4 4 2-2 4 4M14.5 9.5h.01",
  inbox: "M5 5h14v14H5zM5 14h4l1.5 2h3l1.5-2h4",
  list: "M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M9.5 5v14",
  notes: "M7 4h7l4 4v12H7zM10 12h5M10 16h5",
  pause: "M9 6v12M15 6v12",
  play: "M8 5.5v13l10.5-6.5z",
  plus: "M12 5v14M5 12h14",
  rooms: "M5 6h14v10h-8l-4 3.5V16H5z",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M16 16l4 4",
  send: "M12 19V5M6 11l6-6 6 6",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  team: "M9.5 4h5v4.5h-5zM4 15.5h5V20H4zM15 15.5h5V20h-5zM12 8.5V12M6.5 15.5V12h11v3.5",
  terminal: "M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M8 10l2.5 2L8 14M12.5 15H16",
  thinking: "M6 12h.01M12 12h.01M18 12h.01",
  write: "M5 19l1-4L16 5l3 3L9 18z",
  usage: "M6 19v-6M12 19V5M18 19v-9",
} as const;

export type IconName = keyof typeof paths;

defineProps<{ readonly name: IconName }>();
</script>

<template>
  <svg class="icon" :class="`is-${name}`" viewBox="0 0 24 24" aria-hidden="true"><path :d="paths[name]" /></svg>
</template>
