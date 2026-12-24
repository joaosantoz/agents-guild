import { performance } from "node:perf_hooks";
import { spawn } from "node-pty";
import { pause, privateSession } from "./session.mjs";

const program = process.argv[2] ?? "hc";
const session = privateSession(program);
const { address } = session.run("run", "--bg", "--json", "--no-parent", "--", "/bin/cat");
const terminal = spawn(program, ["attach", "--history", "1000", address], { cols: 90, rows: 25, env: session.environment });
let screen = "";
terminal.onData((data) => (screen += data));
await pause(1000);

async function echoTime(letter) {
  const seen = screen.length;
  const start = performance.now();
  terminal.write(letter);
  while (!screen.slice(seen).includes(letter) && performance.now() - start < 2000) await new Promise(setImmediate);
  return performance.now() - start;
}

const times = [];
for (const letter of "abcdefghijklmnopqrstuvwxyz") {
  times.push(await echoTime(letter));
  await pause(40);
}
times.sort((first, second) => first - second);
console.log(`letter echo: median ${times[13].toFixed(1)} ms, slowest ${times.at(-1).toFixed(1)} ms`);
terminal.resize(70, 20);
await pause(500);
const resized = session.run("get", "--json", address);
console.log(`size after resize: ${resized.cols} x ${resized.rows}`);
terminal.kill("SIGKILL");
await pause(500);
console.log(`after the attach is killed, the program is ${session.run("get", "--json", address).state}`);
session.end();
process.exit(0);
