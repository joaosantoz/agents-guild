import type { CardLineView, CardPriority } from "./board.ts";

export type Filter = {
  readonly text: string;
  readonly bot: number | "any" | "none";
  readonly priority: CardPriority | "any";
  readonly epic: number | "any" | "none";
};

export const everything: Filter = { text: "", bot: "any", priority: "any", epic: "any" };

export const longestFilterText = 1000;

export type FilteredCard = Pick<CardLineView, "number" | "title" | "bot" | "priority" | "epic">;

// Without accents, as in the search.
export const folded = (text: string): string => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

// The page and the server ask this for the same cards, so it is the only place with the rule. "titleOf" gives the folded title, which the page keeps.
export function cardFilter<Line extends FilteredCard>({ text, bot, priority, epic }: Filter, prefix: string, titleOf: (line: Line) => string = ({ title }) => folded(title)): (line: Line) => boolean {
  const wanted = folded(text.trim());
  const start = folded(prefix);
  const wantedBot = bot === "none" ? null : bot;
  const wantedEpic = epic === "none" ? null : epic;
  return (line) => (bot === "any" || line.bot === wantedBot) && (priority === "any" || line.priority === priority) && (epic === "any" || line.epic === wantedEpic) && `${start}-${line.number} ${titleOf(line)}`.includes(wanted);
}
