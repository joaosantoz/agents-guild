import type { Sent } from "./requests.ts";
import { undoRefusal } from "./changes.ts";

type Cell<Value> = { value: Value };

export type UndoOptions = {
  readonly send: (change: number, version: number) => Promise<Sent<null>>;
  readonly version: () => number;
  // What the user looks at when the answer was lost.
  readonly lookAt: string;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly cell: <Value>(value: Value) => Cell<Value>;
};

const slow = 1000;
const pause = 50;
const mostPauses = 40;

// The undo of the job or of the look of a bot. It is over only when the page has what was there before, so a second press never sends the old version.
export function createUndo({ send, version, lookAt, wait, cell }: UndoOptions) {
  const problem = cell("");
  const isSlow = cell(false);
  let isSending = false;
  let requests = 0;

  async function markSlow(): Promise<void> {
    const current = (requests += 1);
    await wait(slow);
    if (isSending && current === requests) isSlow.value = true;
  }

  async function undo(change: number): Promise<boolean> {
    if (isSending) return false;
    isSending = true;
    problem.value = "";
    void markSlow();
    const from = version();
    const sent = await send(change, from);
    if (sent.kind === "refused") problem.value = undoRefusal(sent.refusal, lookAt);
    for (let pauses = 0; sent.kind === "done" && pauses < mostPauses && version() === from; pauses += 1) await wait(pause);
    isSending = false;
    isSlow.value = false;
    return sent.kind === "done";
  }

  return { problem: problem as Readonly<Cell<string>>, isSlow: isSlow as Readonly<Cell<boolean>>, undo };
}
