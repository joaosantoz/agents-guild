import type { CardLine } from "./board.ts";

// Only what a filter looks at.
export type DoneCard = Pick<CardLine, "number" | "title" | "bot" | "priority" | "epic">;

export interface BoardPageStore {
  revision(): string;
  // The numbers of the last cards that got to Done, and how many cards are there.
  doneNewest(project: number, limit: number): { readonly numbers: readonly number[]; readonly count: number };
  // Every card of Done, from the last one that got there.
  doneCards(project: number): readonly DoneCard[];
  removedBots(ids: readonly number[]): readonly { readonly id: number; readonly name: string }[];
}
