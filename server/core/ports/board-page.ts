export interface BoardPageStore {
  revision(): string;
  doneNewest(project: number): readonly number[];
}
