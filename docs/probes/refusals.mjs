import { existsSync, readFileSync } from "node:fs";
import { pause, privateSession } from "./session.mjs";

const session = privateSession(process.argv[2] ?? "hc");
const states = ["idle", "working", "done", "blocked"];
const start = (...command) => session.run("run", "--bg", "--json", "--no-parent", "--", ...command).address;
const startAgent = (state, file) => start("/bin/sh", "-c", `printf '\\033]7501;state=${state}:app=stand-in\\033\\\\'; exec cat > "${session.root}/${file}"`);
const agents = states.map((state) => startAgent(state, state));
const onlyIfIdle = states.map((state) => startAgent(state, `${state}-if-idle`));
const finished = start("/bin/sleep", "0");
await pause(1500);
const send = (address, ...options) => session.run("send", "--json", ...options, "--", address, "MESSAGE");
const received = (file) => (existsSync(`${session.root}/${file}`) ? readFileSync(`${session.root}/${file}`, "utf8") : "");
states.forEach((state, index) => console.log(`--if idle, ${state}: ${JSON.stringify(send(onlyIfIdle[index], "--if", "idle"))}, received ${JSON.stringify(received(`${state}-if-idle`))}`));
states.forEach((state, index) => console.log(`${state}: ${JSON.stringify(send(agents[index]))}, received ${JSON.stringify(received(state))}`));
console.log(`finished: ${JSON.stringify(send(finished))}`);
console.log(`unknown terminal: ${JSON.stringify(send("t99"))}`);
console.log(`unknown machine: ${JSON.stringify(send("nowhere/t1"))}`);
session.end();
