import assert from "node:assert/strict";
import { readFormatted } from "../web/formatted/blocks.ts";

// The time of this thread, because a computer with other work delays the clock and not this.
function timeToRead(text: string, hasPaths: boolean): number {
  const start = process.threadCpuUsage();
  readFormatted(text, hasPaths);
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / 1000;
}

// A slow machine takes longer for both texts, so what is compared is how the time grows. Twice the text takes
// twice the time, and four times when the time grows with the square of the text.
export function growsWithItsText(half: string, whole: string, name: string, hasPaths = false): void {
  let [small, big] = [Infinity, Infinity];
  for (let round = 0; round < 10; round += 1) {
    small = Math.min(small, timeToRead(half, hasPaths));
    big = Math.min(big, timeToRead(whole, hasPaths));
    if (big <= 3 * small + 10 && big < 500) return;
  }
  assert.fail(`${name}: ${small} ms, and ${big} ms for twice the text`);
}
