import { ref } from "vue";

// What waits for the user. The page has one title, and only App.vue writes it.
export const waitsInTitle = ref(0);
