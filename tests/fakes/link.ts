import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { Readable, Writable } from "node:stream";

const [frozen = "", line = ""] = process.argv.slice(2);
const far = spawn("/bin/sh", ["-c", line], { stdio: ["pipe", "pipe", "inherit"] });

function pass(from: Readable, to: Writable): void {
  const held: Buffer[] = [];
  from.on("data", (data: Buffer) => void (held.length || existsSync(frozen) ? held.push(data) : to.write(data)));
  from.on("end", () => to.end());
  setInterval(() => {
    if (held.length && !existsSync(frozen)) held.splice(0).forEach((data) => to.write(data));
  }, 20);
}

pass(process.stdin, far.stdin);
pass(far.stdout, process.stdout);
far.on("exit", () => process.exit());
process.stdin.on("end", () => setTimeout(() => process.exit(), 500));
