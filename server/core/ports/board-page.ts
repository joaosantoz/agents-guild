export interface BoardPageStore {
  revision(): string;
  // The numbers of the last cards that got to Done, and how many cards are there.
  doneNewest(project: number, limit: number): { readonly numbers: readonly number[]; readonly count: number };
  removedBots(ids: readonly number[]): readonly { readonly id: number; readonly name: string }[];
}
