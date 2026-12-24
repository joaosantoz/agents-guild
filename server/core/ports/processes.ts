export interface Processes {
  parents(process: number): Promise<readonly number[]>;
}
