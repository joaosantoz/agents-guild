import { onUnmounted, type Ref, ref, watch } from "vue";
import { createEnd } from "./end.ts";

export function followEnd(area: Readonly<Ref<HTMLElement | null>>) {
  const end = createEnd(() => area.value, ref);
  const observer = new ResizeObserver(end.resized);
  watch(area, (element) => {
    observer.disconnect();
    if (element) observer.observe(element);
  }, { flush: "post" });
  onUnmounted(() => observer.disconnect());
  return end;
}
