import { onUnmounted, ref } from "vue";
import type { Given } from "./attached.ts";

const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;

// A folder comes as a file without content, and only its entry says what it is.
export function filesIn({ items, files }: DataTransfer): readonly Given[] {
  const entries = [...items].filter(({ kind }) => kind === "file").map((item) => ({ file: item.getAsFile(), isFolder: item.webkitGetAsEntry()?.isDirectory ?? false }));
  const known = entries.flatMap(({ file, isFolder }) => (file ? [{ name: file.name, blob: file, ...(isFolder && { isFolder }) }] : []));
  return known.length ? known : [...files].map((file) => ({ name: file.name, blob: file }));
}

// A file dropped where nothing takes it would open in place of the page.
export function refuseDrops(target: Pick<Window, "addEventListener">): void {
  target.addEventListener("dragover", (event) => {
    if (event.defaultPrevented || !hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  });
  target.addEventListener("drop", (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
}

const millisecondsWithoutFile = 200;

// `on` goes in the element that takes the files. The browser says that a file is over it many times in a second, and
// nothing surer when it leaves.
export function useDrop(take: (files: readonly Given[]) => void) {
  const isOver = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = (): void => {
    clearTimeout(timer);
    isOver.value = false;
  };
  onUnmounted(leave);
  return {
    isOver,
    on: {
      dragover: (event: DragEvent): void => {
        if (!event.dataTransfer || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        isOver.value = true;
        clearTimeout(timer);
        timer = setTimeout(leave, millisecondsWithoutFile);
      },
      drop: (event: DragEvent): void => {
        if (!event.dataTransfer || !hasFiles(event)) return;
        event.preventDefault();
        leave();
        take(filesIn(event.dataTransfer));
      },
    },
  };
}
