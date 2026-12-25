export type CheckProcess = { readonly number: number; readonly startedAt: string };

export type CheckEnd =
  | { readonly kind: "passed" | "timeLimit" | "cut" | "notFound" | "folderChanged" | "notStarted" }
  | { readonly kind: "failed"; readonly exitCode: number }
  | { readonly kind: "signal"; readonly signal: number };

export type CheckResult = { readonly end: CheckEnd; readonly output: string; readonly left: number | null };

export type CheckRequest = { readonly command: string; readonly folder: string; readonly folderIdentity: string };

export type RunningCheck = { readonly ended: Promise<CheckResult>; readonly stop: () => void };

export interface CheckRunner {
  readonly path: string;
  readonly limitMilliseconds: number;
  identityOf(folder: string): string | null;
  isRepository(folder: string): boolean;
  run(request: CheckRequest, save: (process: CheckProcess) => void): RunningCheck;
  isAlive(process: CheckProcess): boolean;
}
