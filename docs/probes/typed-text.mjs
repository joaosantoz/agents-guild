import { spawn as start } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node-pty";
import { pause, privateSession } from "./session.mjs";

const program = process.argv[2] ?? "hc";
const session = privateSession(program);
mkdirSync(`${session.root}/home/.config/herdr-core`, { recursive: true });
writeFileSync(`${session.root}/home/.config/herdr-core/config.toml`, "draft_wait = 8\n");
writeFileSync(`${session.root}/agent.sh`, `printf '\\033]7501;state=working:app=x\\033\\\\'; sleep 1; printf '\\033]7501;state=idle:app=x\\033\\\\'; exec cat > "$1"\n`);

async function sendOverText(name, isSenderKilled) {
  const received = `${session.root}/${name}`;
  const { address } = session.run("run", "--bg", "--json", "--no-parent", "--", "/bin/sh", `${session.root}/agent.sh`, received);
  const terminal = spawn(program, ["attach", address], { cols: 90, rows: 25, env: session.environment });
  terminal.onData(() => {});
  await pause(2500);
  terminal.write("typed text ");
  await pause(300);
  const sender = start(program, ["send", "--json", "--", address, "MESSAGE"], { env: session.environment, stdio: "ignore" });
  await pause(2000);
  const isWaiting = sender.exitCode === null;
  if (isSenderKilled) sender.kill("SIGKILL");
  await pause(14000);
  console.log(`${name}: after 2 s the send ${isWaiting ? "still waits" : "ended"}; the program received ${JSON.stringify(readFileSync(received, "utf8"))}`);
  terminal.kill();
}

await Promise.all([sendOverText("sender-alive", false), sendOverText("sender-killed", true)]);
session.end();
process.exit(0);
