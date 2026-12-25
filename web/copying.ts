import { onUnmounted, type Ref, ref } from "vue";

export type Copied = "Copied" | "Not copied" | null;

// What a button that copies says for 2 seconds.
export function useCopying(): { readonly result: Readonly<Ref<Copied>>; readonly copy: (text: string) => Promise<void> } {
  const result = ref<Copied>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onUnmounted(() => clearTimeout(timer));
  return {
    result,
    copy: async (text) => {
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(text);
        result.value = "Copied";
      } catch {
        result.value = "Not copied";
      }
      timer = setTimeout(() => (result.value = null), 2000);
    },
  };
}
