import { setPriority } from "node:os";

const refusals: readonly unknown[] = ["EACCES", "EPERM"];

const isRefused = (error: unknown): boolean => {
  const { info } = error as { readonly info?: { readonly code?: unknown } };
  return refusals.includes(info?.code);
};

// A process that already has a lower priority than this one can't go back up to it, and keeps the one that it has.
export function lowerPriorityTo(priority: number, set: (priority: number) => void = setPriority): void {
  try {
    set(priority);
  } catch (error) {
    if (!isRefused(error)) throw error;
  }
}
