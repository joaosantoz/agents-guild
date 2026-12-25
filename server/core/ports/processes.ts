export interface Processes {
  // In milliseconds since 1970, with whole seconds. Null when the process ended.
  startOf(process: number): Promise<number | null>;
  parents(process: number): Promise<readonly number[]>;
}
