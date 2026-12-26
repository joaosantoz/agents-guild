import type { CardLineView, EpicView } from "../../contract/board.ts";
import { cardFilter, everything, type Filter, folded } from "../../contract/board-filter.ts";

export { everything, type Filter };

export const isFiltering = ({ text, bot, priority, epic }: Filter): boolean => text.trim() !== "" || bot !== "any" || priority !== "any" || epic !== "any";

export function withPresentEpic(filter: Filter, epics: readonly EpicView[]): Filter {
  const isPresent = filter.epic === "none" ? epics.length > 0 : epics.some(({ id }) => id === filter.epic);
  return filter.epic === "any" || isPresent ? filter : { ...filter, epic: "any" };
}

// The board gives a new line when a card changes.
const read = new WeakMap<CardLineView, string>();

function titleOf(line: CardLineView): string {
  const title = read.get(line) ?? folded(line.title);
  read.set(line, title);
  return title;
}

export const filtered = (lines: readonly CardLineView[], filter: Filter, prefix: string): readonly CardLineView[] => lines.filter(cardFilter(filter, prefix, titleOf));

const pauseBeforeFiltering = 100;

export function typedText(apply: (text: string) => void) {
  let text = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopWaiting = (): void => clearTimeout(timer);
  const flush = (): void => {
    stopWaiting();
    apply(text);
  };
  return {
    write: (next: string): void => {
      text = next;
      stopWaiting();
      if (next === "") return flush();
      timer = setTimeout(flush, pauseBeforeFiltering);
    },
    flush,
    reset: (): void => {
      stopWaiting();
      text = "";
    },
  };
}
