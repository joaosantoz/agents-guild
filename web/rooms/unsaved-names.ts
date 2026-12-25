import { reactive } from "vue";

// The profile leaves the page with its room. A name that is being written stays for when the user comes back.
export const unsavedNames = reactive(new Map<number, string>());
