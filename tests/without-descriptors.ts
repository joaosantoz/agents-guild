import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const server = new URL("../server/", import.meta.url).href;

// Runs `body`, which leaves its answer in `answer`, in a process that has no free descriptor. An error that nobody hears ends that process, as it would end the server.
export function answerWithoutDescriptors(imports: string, body: string): unknown {
  const script = `import { openSync, writeSync } from "node:fs";
    ${imports.replaceAll("SERVER/", server)}
    let answer = null;
    try { for (;;) openSync("/dev/null", "r"); } catch {}
    ${body}
    await new Promise((resolve) => setTimeout(resolve, 300));
    writeSync(1, JSON.stringify(answer));
    process.exit(7);`;
  const { status, stdout, stderr } = spawnSync("/bin/sh", ["-c", 'ulimit -n 100; exec "$0" --input-type=module -e "$1"', process.execPath, script], { encoding: "utf8", timeout: 10_000 });
  assert.equal(status, 7, stderr);
  return JSON.parse(stdout);
}
