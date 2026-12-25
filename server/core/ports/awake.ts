// `ended` resolves when the request is over, by its own time limit or by a problem.
export type AwakeRequest = { readonly ended: Promise<"ended" | "failed">; readonly release: () => void };

export type Battery = { readonly isInUse: boolean; readonly percent: number };

export interface Awake {
  // Asks the system not to sleep while nobody uses it. The request ends by itself after `awakeSeconds`, and when the server ends.
  request(): AwakeRequest;
  // Null when there is no battery, or when it can't be read.
  battery(): Promise<Battery | null>;
}

export const awakeSeconds = 60;
