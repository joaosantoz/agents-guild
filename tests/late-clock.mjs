// Loaded before a program, it starts the clock four minutes late and makes it run five times faster until it reaches the real time.
// It is never ahead of the real time, so a file that is written now isn't older than the program thinks. The programs of one test share the start, which is a time in a file.
import { readFileSync } from "node:fs";

const rate = 5;
const late = 4 * 60_000;
const RealDate = globalThis.Date;
const start = Number(readFileSync(process.env.LATE_CLOCK_FILE, "utf8"));

function now() {
  const time = RealDate.now();
  return Math.min(time, Math.round(start - late + (time - start) * rate));
}

globalThis.Date = class extends RealDate {
  constructor(...given) {
    super(...(given.length ? given : [now()]));
  }

  static now() {
    return now();
  }
};
