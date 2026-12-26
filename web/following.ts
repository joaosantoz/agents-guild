import { onUnmounted, type Ref, ref, watch } from "vue";
import { createEnd } from "./end.ts";
import { holdLine } from "./holding.ts";

export function followEnd(area: Readonly<Ref<HTMLElement | null>>) {
  const end = createEnd(() => area.value, ref, holdLine);
  const observer = new ResizeObserver(end.resized);
  watch(area, (element) => {
    observer.disconnect();
    if (element) observer.observe(element);
  }, { flush: "post" });
  onUnmounted(() => observer.disconnect());
  return end;
}
