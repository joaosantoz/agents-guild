import { pause, privateSession } from "./session.mjs";

const session = privateSession(process.argv[2] ?? "hc");
const start = (...command) => session.run("run", "--bg", "--json", "--no-parent", "--keep", "--", ...command).address;
const describe = (address) => {
  const { state, argv, keep, pid, created_ms: created } = session.run("get", "--json", address);
  return JSON.stringify({ state, argv, keep, hasPid: Boolean(pid), created });
};
const killed = start("/bin/sleep", "60");
const finished = start("/bin/sleep", "1");
await pause(500);
console.log(`before: ${describe(killed)}`);
process.kill(session.run("get", "--json", killed).pid, "SIGKILL");
await pause(3000);
console.log(`after its program was killed: ${describe(killed)}`);
console.log(`after a program that ended by itself: ${describe(finished)}`);
const lost = start("/bin/sleep", "60");
await pause(500);
session.killEverything();
session.run("ls", "--json");
await pause(300);
console.log(`right after the core died: ${describe(lost)}`);
await pause(3000);
console.log(`3 s later: ${describe(lost)}`);
session.end();
