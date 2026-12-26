import assert from "node:assert/strict";

type Kill = (id: number, signal: NodeJS.Signals) => unknown;

// For process.kill, 0 is the whole group of who asks, and a negative number is another group.
const isProcess = (id: unknown): id is number => Number.isSafeInteger(id) && Number(id) > 0;

// A program can end after it creates its file and before it writes its number, which leaves the file empty. "0" and "" are the same number.
export const processIn = (text: string): number | null => (/^[1-9]\d*$/.test(text.trim()) && isProcess(Number(text)) ? Number(text) : null);

export function endProcess(id: unknown, signal: NodeJS.Signals = "SIGTERM", kill: Kill = process.kill): void {
  assert.ok(isProcess(id), `${String(id)} isn't the number of a process, so nothing was ended`);
  kill(id, signal);
}

export function isAlive(id: number): boolean {
  try {
    return isProcess(id) && process.kill(id, 0);
  } catch {
    return false;
  }
}

// The ones with a right number end also when another one is wrong, and then the test says which one.
export function endAll(ids: readonly unknown[], kill: Kill = process.kill, isRunning = isAlive): void {
  ids.filter(isProcess).filter(isRunning).forEach((id) => kill(id, "SIGKILL"));
  const wrong = ids.filter((id) => !isProcess(id));
  assert.deepEqual(wrong, [], "these aren't numbers of a process, so nothing was ended for them");
}
