import { text } from "node:stream/consumers";
import { setTimeout as wait } from "node:timers/promises";
import { endLeft, type Opened } from "./left.ts";

// The tests hold the other end of this pipe. It closes when they end, also with SIGKILL, when no cleanup of theirs runs.
const lines = (await text(process.stdin)).split("\n").filter(Boolean);
const opened = lines.map((line): Opened => JSON.parse(line));

// A command of the tests that was starting a private hc goes on after they end, so one look isn't enough.
for (let look = 0; look < 5; look += 1) {
  await wait(1000);
  await endLeft(opened);
}
