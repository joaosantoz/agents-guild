import { execFileSync, spawn } from "node:child_process";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { agent, change, count, deliverAll, describe, liveSession, openQueue, recover, startAgent } from "./queue.mjs";
import { pause } from "./session.mjs";

const [phase, point, keeping = "sync", synchronous = "full"] = process.argv.slice(2);
const lazyfs = process.env.LAZYFS ?? "/opt/lazyfs/lazyfs/build/lazyfs";
const root = "/var/lib/guild-probe";
const data = `${root}/data`;
const conversation = `${data}/conversation`;
const fifo = "/tmp/guild-probe.fifo";
const environment = { HOME: `${root}/home`, XDG_STATE_HOME: `${root}/state`, XDG_RUNTIME_DIR: "/tmp/guild-probe", HC_SESSION: "probe", PATH: process.env.PATH, TERM: "xterm-256color", SHELL: "/bin/sh" };

const session = {
  root,
  run: (...options) => {
    try {
      return JSON.parse(execFileSync("hc", options, { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    } catch (error) {
      return { failure: JSON.parse(error.stderr).error.kind, exitCode: error.status };
    }
  },
};

async function mountData() {
  [data, `${root}/disk`, environment.XDG_RUNTIME_DIR].forEach((path) => mkdirSync(path, { recursive: true, mode: 0o700 }));
  writeFileSync(`${root}/lazyfs.toml`, `[faults]\nfifo_path="${fifo}"\n[cache]\napply_eviction=false\n[cache.simple]\ncustom_size="256mb"\nblocks_per_page=1\n[filesystem]\nlog_all_operations=false\nlogfile=""\n`);
  spawn(lazyfs, [data, "--config-path", `${root}/lazyfs.toml`, "-o", "allow_other", "-o", "modules=subdir", "-o", `subdir=${root}/disk`, "-f"], { detached: true, stdio: "ignore" }).unref();
  const isMounted = () => readFileSync("/proc/mounts", "utf8").includes(` ${data} fuse`);
  for (let attempt = 0; attempt < 100 && !isMounted(); attempt += 1) await pause(50);
  if (!isMounted()) throw new Error("lazyfs did not mount");
}

function keep(path, text) {
  const file = openSync(path, "w");
  writeSync(file, text);
  fsyncSync(file);
  closeSync(file);
}

async function cutThePower() {
  writeFileSync(fifo, "lazyfs::clear-cache\n");
  await pause(300);
  execFileSync("systemctl", ["poweroff", "--force", "--force"]);
}

async function before() {
  if (readFileSync("/proc/mounts", "utf8").includes(` ${data} fuse`)) execFileSync("umount", ["-l", data]);
  rmSync(root, { recursive: true, force: true });
  await mountData();
  ["home", "state"].forEach((name) => mkdirSync(`${root}/${name}`, { mode: 0o700 }));
  writeFileSync(`${root}/agent.mjs`, agent);
  execFileSync("sync");
  const queue = openQueue(`${data}/queue.db`, synchronous);
  [1, 2, 3].forEach((id) => queue.prepare("insert into deliveries (id, bot, state) values (?, 'bot', 'waiting')").run(id));
  queue.exec("pragma wal_checkpoint(full)");
  await startAgent(session, queue, conversation, keeping);
  await deliverAll(session, queue, conversation, point);
  keep(`${root}/before`, JSON.stringify({ states: describe(queue, conversation), terminal: liveSession(queue).address, boot: readFileSync("/proc/uptime", "utf8") }));
  await cutThePower();
}

async function after() {
  await mountData();
  const known = JSON.parse(readFileSync(`${root}/before`, "utf8"));
  const queue = openQueue(`${data}/queue.db`, synchronous);
  const onDisk = describe(queue, conversation);
  const old = session.run("get", "--json", known.terminal);
  const terminal = await recover(session, queue, conversation, keeping);
  await deliverAll(session, queue, conversation);
  const recovered = describe(queue, conversation);
  const doubt = queue.prepare("select id from deliveries where state = 'unconfirmed' and session = ?").get(liveSession(queue).id);
  if (doubt) {
    change(queue, doubt.id, "cancelled");
    await deliverAll(session, queue, conversation);
  }
  const programs = session.run("ls", "--json", "--all").terminals.map(({ address }) => session.run("get", "--json", address));
  const typed = programs.map(({ address }) => [address, execFileSync("hc", ["read", "--lines", "200", "--", address], { env: environment, encoding: "utf8" })]);
  console.log(JSON.stringify({ point, keeping, synchronous, atTheCut: known.states, onDisk, oldTerminal: old.failure ?? old.state, terminal, recovered, afterCancel: doubt ? describe(queue, conversation) : null, copies: [1, 2, 3].map((id) => count(conversation, "message", id)), terminals: programs.map(({ address, state, argv }) => `${address} ${state} ${argv?.[1]?.split("/").at(-1) ?? argv}`), typedOutsideTheAgent: typed.filter(([address, screen]) => screen.includes("<message=") && !programs.find((program) => program.address === address).argv?.[1]?.endsWith("agent.mjs")).map(([address]) => address) }));
  session.run("server", "stop");
  process.exit(0);
}

if (process.env.MAY_POWER_OFF !== "yes") throw new Error("This test powers off the machine that runs it. Run it as root in a throwaway Linux VM, with MAY_POWER_OFF=yes.");
await (phase === "before" ? before() : after());
