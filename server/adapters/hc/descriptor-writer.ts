import { writeSync } from "node:fs";

export type DescriptorWriterOptions = {
  readonly descriptor: number;
  // False from the moment before the descriptor closes. After it, the same number can be of any file that the server opens.
  readonly isOpen: () => boolean;
  readonly write?: (descriptor: number, bytes: Uint8Array) => number;
  readonly after?: (milliseconds: number, act: () => void) => void;
};

const shortestWait = 1;
const longestWait = 20;
const mostInOneTurn = 64 * 1024;

const isFull = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "EAGAIN";

const later = (milliseconds: number, act: () => void) => void setTimeout(act, milliseconds);

// Each write is synchronous and comes right after the question, so the descriptor can't close between them. It never blocks, because node-pty opens the PTY without blocking.
export function createDescriptorWriter({ descriptor, isOpen, write = writeSync, after = later }: DescriptorWriterOptions): (text: string) => void {
  let waiting: readonly Buffer[] = [];
  let wait = shortestWait;
  let isWaiting = false;

  function goOnAfter(milliseconds: number): void {
    isWaiting = true;
    after(milliseconds, () => {
      isWaiting = false;
      send();
    });
  }

  function writeOnce(bytes: Buffer): number | "full" | "ended" {
    try {
      return write(descriptor, bytes);
    } catch (error) {
      return isFull(error) ? "full" : "ended";
    }
  }

  function send(): void {
    let written = 0;
    while (waiting[0] && isOpen()) {
      if (written >= mostInOneTurn) return goOnAfter(0);
      const [first, ...others] = waiting;
      const result = writeOnce(first.subarray(0, mostInOneTurn));
      if (result === "full" || result === 0) {
        wait = written > 0 ? shortestWait : Math.min(wait * 2, longestWait);
        return goOnAfter(wait);
      }
      if (result === "ended") break;
      written += result;
      waiting = result < first.length ? [first.subarray(result), ...others] : others;
    }
    waiting = [];
    wait = shortestWait;
  }

  return (text) => {
    if (text === "" || !isOpen()) return;
    waiting = [...waiting, Buffer.from(text)];
    if (!isWaiting) send();
  };
}
