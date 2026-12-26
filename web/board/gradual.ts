import { nextTick, onMounted, onUnmounted, type Ref, ref } from "vue";

const linesAtATime = 4;

const isBelow = (line: Element): boolean => line.getClientRects().length === 0 || line.getBoundingClientRect().top >= innerHeight;

// How many lines of a list, from the first, have their format. The ones on the screen have it in the first frame. The others follow, a few after each frame, so a card with many comments opens as fast as one with few.
export function useGradual(list: Readonly<Ref<HTMLElement | null>>) {
  const formatted = ref(0);
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop(): void {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  }

  function goOn(): void {
    if (formatted.value >= (list.value?.children.length ?? 0)) {
      formatted.value = Infinity;
      return;
    }
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        formatted.value += linesAtATime;
        goOn();
      });
    });
  }

  // A text changes its height with its format, so this comes before a scroll to a line.
  function formatAll(): Promise<void> {
    stop();
    formatted.value = Infinity;
    return nextTick();
  }

  onMounted(async () => {
    await nextTick();
    const lines = [...(list.value?.children ?? [])];
    const first = lines.findIndex(isBelow);
    formatted.value = Math.max(formatted.value, first === -1 ? Infinity : first);
    goOn();
  });
  onUnmounted(stop);

  return { formatted, formatAll };
}
