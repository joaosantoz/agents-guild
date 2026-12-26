import { onUnmounted, type Ref, ref, watch } from "vue";
import { createEnd } from "./end.ts";
import { holdReading } from "./reading.ts";

export function followEnd(area: Readonly<Ref<HTMLElement | null>>) {
  const end = createEnd(() => area.value, (value): Ref<boolean> => ref(value), holdReading);
  const observer = new ResizeObserver(end.resized);
  watch(area, (element) => {
    observer.disconnect();
    if (element) observer.observe(element);
  }, { flush: "post" });
  onUnmounted(() => observer.disconnect());
  return end;
}
