export interface BoardPageStore {
  revision(): string;
  doneNewest(project: number): readonly number[];
  removedBots(ids: readonly number[]): readonly { readonly id: number; readonly name: string }[];
}
