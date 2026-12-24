import type { CardLineView, CardPriority } from "../../contract/board.ts";

export type Filter = {
  readonly text: string;
  readonly bot: number | "any" | "none";
  readonly priority: CardPriority | "any";
};

export const everything: Filter = { text: "", bot: "any", priority: "any" };

export const isFiltering = ({ text, bot, priority }: Filter): boolean => text.trim() !== "" || bot !== "any" || priority !== "any";

export function filtered(lines: readonly CardLineView[], { text, bot, priority }: Filter, prefix: string): readonly CardLineView[] {
  const wanted = text.trim().toLowerCase();
  const wantedBot = bot === "none" ? null : bot;
  return lines.filter(
    (line) => `${prefix}-${line.number} ${line.title}`.toLowerCase().includes(wanted) && (bot === "any" || line.bot === wantedBot) && (priority === "any" || line.priority === priority),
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
