import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { configure, endChild, onFreePort, outputWith, root } from "./running.ts";
import { fakeSession } from "./sessions.ts";

// The server writes in stdout only when it starts, so the test asks for the later lines.
const writes = "process.on('SIGUSR2', () => { console.log('line'); console.error('line'); process.send('written'); })";
const program = ["--import", `data:text/javascript,${encodeURIComponent(writes)}`, `${root}server/main.ts`];

for (const unread of [["stdout"], ["stderr"], ["stdout", "stderr"]] as const) {
  test(`the server goes on when nobody reads its ${unread.join(" and ")} any more, and ends as it should`, async (context) => {
    const session = fakeSession(context);
    await onFreePort(async (port) => {
      const child = spawn(process.execPath, [...program, configure(session, { port })], { env: session.options.environment, stdio: ["ignore", "pipe", "pipe", "ipc"] });
      context.after(() => endChild(child));
      const exited = once(child, "exit");
      await outputWith(child, "#token=");
      unread.forEach((name) => child[name]?.destroy());
      // The console itself hides the error of the first line.
      for (let count = 0; count < 3; count += 1) {
        const written = once(child, "message");
        child.kill("SIGUSR2");
        await Promise.race([written, exited]);
      }
      assert.equal(await fetch(`http://127.0.0.1:${port}`).then(({ status }) => status, () => "the server ended"), 200);
      child.kill("SIGTERM");
      assert.deepEqual(await exited, [0, null]);
    });
  });
}
