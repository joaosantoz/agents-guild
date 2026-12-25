// Loaded only by the server of a test. It writes the number of each program that the server starts, so the test can wait for them.
import type { ChildProcess } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { appendFileSync } from "node:fs";

subscribe("child_process", (message) => {
  const { process: child } = message as { readonly process: ChildProcess };
  // The number exists only after this call, when the program has started.
  queueMicrotask(() => child.pid && appendFileSync(process.env.PROGRAMS_FILE ?? "", `${child.pid}\n`));
});
