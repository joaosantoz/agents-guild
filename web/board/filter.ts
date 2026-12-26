import type { CardLineView, CardPriority, EpicView } from "../../contract/board.ts";

export type Filter = {
  readonly text: string;
  readonly bot: number | "any" | "none";
  readonly priority: CardPriority | "any";
  readonly epic: number | "any" | "none";
};

export const everything: Filter = { text: "", bot: "any", priority: "any", epic: "any" };

export const isFiltering = ({ text, bot, priority, epic }: Filter): boolean => text.trim() !== "" || bot !== "any" || priority !== "any" || epic !== "any";

export function withPresentEpic(filter: Filter, epics: readonly EpicView[]): Filter {
  const isPresent = filter.epic === "none" ? epics.length > 0 : epics.some(({ id }) => id === filter.epic);
  return filter.epic === "any" || isPresent ? filter : { ...filter, epic: "any" };
}

// Without accents, as in the search.
const folded = (text: string): string => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

// The board gives a new line when a card changes.
const read = new WeakMap<CardLineView, string>();

function titleOf(line: CardLineView): string {
  const title = read.get(line) ?? folded(line.title);
  read.set(line, title);
  return title;
}

export function filtered(lines: readonly CardLineView[], { text, bot, priority, epic }: Filter, prefix: string): readonly CardLineView[] {
  const wanted = folded(text.trim());
  const start = folded(prefix);
  const wantedBot = bot === "none" ? null : bot;
  const wantedEpic = epic === "none" ? null : epic;
  return lines.filter(
    (line) => `${start}-${line.number} ${titleOf(line)}`.includes(wanted) && (bot === "any" || line.bot === wantedBot) && (priority === "any" || line.priority === priority) && (epic === "any" || line.epic === wantedEpic),
  );
}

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
